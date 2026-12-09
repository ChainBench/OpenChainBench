package main

import (
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"
)

func metricValue(t *testing.T, c prometheus.Metric) float64 {
	t.Helper()
	var m dto.Metric
	if err := c.Write(&m); err != nil {
		t.Fatal(err)
	}
	if m.GetCounter() != nil {
		return m.GetCounter().GetValue()
	}
	return m.GetGauge().GetValue()
}

func completeBNBReport() tradeReport {
	return newTradeReport([]float64{449.7}, 100, signer, "PancakeSwap V3", "buy")
}

func winnersOf(hist []raceResult) [][]string {
	out := make([][]string, 0, len(hist))
	for _, h := range hist {
		out = append(out, h.winners)
	}
	return out
}

func TestCompleteRace(t *testing.T) {
	const hash = "0xe1967493267effb53cd9bb234d0ef1a9a7433e93f8d3147eb5831f617b3f70aa"
	stub := newTradeReport([]float64{449.7}, 100, signer, "", "buy")
	cases := []struct {
		name         string
		play         func(b *raceBook, t0 time.Time)
		wantRaw      string
		wantComplete []string
	}{
		{
			name: "first arrival without venue loses to the first complete report",
			play: func(b *raceBook, t0 time.Time) {
				b.observe("codex", "bnb", "eu-west", hash, t0, 0)
				b.report("codex", "bnb", "eu-west", hash, t0, stub)
				b.observe("okx", "bnb", "eu-west", hash, t0.Add(50*time.Millisecond), 0)
				b.report("okx", "bnb", "eu-west", hash, t0.Add(50*time.Millisecond), completeBNBReport())
				b.observe("birdeye", "bnb", "eu-west", hash, t0.Add(100*time.Millisecond), 0)
				b.report("birdeye", "bnb", "eu-west", hash, t0.Add(100*time.Millisecond), completeBNBReport())
			},
			wantRaw:      "codex",
			wantComplete: []string{"okx"},
		},
		{
			name: "a complete report sent after a bare emission is timed at its own arrival",
			play: func(b *raceBook, t0 time.Time) {
				b.observe("codex", "bnb", "eu-west", hash, t0, 0)
				b.observe("okx", "bnb", "eu-west", hash, t0.Add(100*time.Millisecond), 0)
				b.report("okx", "bnb", "eu-west", hash, t0.Add(100*time.Millisecond), completeBNBReport())
				b.report("codex", "bnb", "eu-west", hash, t0.Add(300*time.Millisecond), completeBNBReport())
			},
			wantRaw:      "codex",
			wantComplete: []string{"okx"},
		},
		{
			name: "no complete report scores the raw race only",
			play: func(b *raceBook, t0 time.Time) {
				b.observe("codex", "bnb", "eu-west", hash, t0, 0)
				b.report("codex", "bnb", "eu-west", hash, t0, stub)
				b.observe("mobula", "bnb", "eu-west", hash, t0.Add(20*time.Millisecond), 0)
				b.report("mobula", "bnb", "eu-west", hash, t0.Add(20*time.Millisecond), stub)
			},
			wantRaw:      "codex",
			wantComplete: nil,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			withPoolTrades(t, func(p *refClock) { p.observe("bnb", hash, time.Now()) })
			b := newTestBook()
			trustMakers(b, "bnb", "codex", "okx", "birdeye", "mobula")
			t0 := time.Now()
			tc.play(b, t0)
			b.resolve(t0.Add(raceWindow + time.Second))

			raw := winnersOf(b.raw.history["bnb|eu-west"])
			if len(raw) != 1 || len(raw[0]) != 1 || raw[0][0] != tc.wantRaw {
				t.Errorf("raw winners = %v, want [[%s]]", raw, tc.wantRaw)
			}
			complete := winnersOf(b.complete.history["bnb|eu-west"])
			switch {
			case tc.wantComplete == nil && len(complete) != 0:
				t.Errorf("complete winners = %v, want no scored race", complete)
			case tc.wantComplete != nil && (len(complete) != 1 || len(complete[0]) != 1 || complete[0][0] != tc.wantComplete[0]):
				t.Errorf("complete winners = %v, want [%v]", complete, tc.wantComplete)
			}
		})
	}
}

func TestCompleteRaceKeepsNonCompliantFeedsAtZero(t *testing.T) {
	const hash = "0xc7d5deaf91b8b92a2c8efd18953ca464f822f9760a9170ddd42e654d8d766a0f"
	const region = "complete-share-test"
	withPoolTrades(t, func(p *refClock) { p.observe("bnb", hash, time.Now()) })
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx", "birdeye")
	t0 := time.Now()
	b.observe("codex", "bnb", region, hash, t0, 0)
	b.report("codex", "bnb", region, hash, t0, newTradeReport([]float64{449.7}, 100, signer, "", "buy"))
	b.observe("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), 0)
	b.report("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), completeBNBReport())
	b.observe("birdeye", "bnb", region, hash, t0.Add(60*time.Millisecond), 0)
	b.report("birdeye", "bnb", region, hash, t0.Add(60*time.Millisecond), completeBNBReport())
	b.resolve(t0.Add(raceWindow + time.Second))

	if !b.complete.participants["bnb|"+region]["codex"] {
		t.Fatal("codex took part in the race but is not published, so its row would vanish instead of reading 0%")
	}
	want := map[string]float64{"codex": 0, "okx": 100, "birdeye": 0}
	for a, w := range want {
		if got := metricValue(t, headLagCompleteFirstShare.WithLabelValues(a, "bnb", region)); got != w {
			t.Errorf("head_lag_complete_first_share_pct{aggregator=%q} = %v, want %v", a, got, w)
		}
	}
	if got := metricValue(t, headLagReportVerdict.WithLabelValues("codex", "bnb", region, "missing_venue")); got != 1 {
		t.Errorf("codex missing_venue verdicts = %v, want 1", got)
	}
}

func TestCompleteShareExpiresWithoutWinners(t *testing.T) {
	const region = "complete-expiry-test"
	const won, bare = "0x01", "0x02"
	withPoolTrades(t, func(p *refClock) {
		p.observe("bnb", won, time.Now())
		p.observe("bnb", bare, time.Now())
	})
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx")
	stub := newTradeReport([]float64{449.7}, 100, signer, "", "buy")
	play := func(hash string, okx tradeReport) {
		t0 := time.Now()
		b.observe("codex", "bnb", region, hash, t0, 0)
		b.report("codex", "bnb", region, hash, t0, stub)
		b.observe("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), 0)
		b.report("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), okx)
		b.resolve(t0.Add(raceWindow + time.Second))
	}

	play(won, completeBNBReport())
	b.complete.history["bnb|"+region][0].at = time.Now().Add(-raceShareSpan - time.Hour)
	play(bare, stub)

	for _, a := range []string{"okx", "codex"} {
		if headLagCompleteFirstShare.DeleteLabelValues(a, "bnb", region) {
			t.Errorf("%s share still published after a day without a complete race", a)
		}
	}
}

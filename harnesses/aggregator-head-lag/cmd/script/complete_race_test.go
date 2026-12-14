package main

import (
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
	dto "github.com/prometheus/client_model/go"
)

func publishedShares(t *testing.T, region string) map[string]float64 {
	t.Helper()
	ch := make(chan prometheus.Metric)
	go func() {
		headLagCompleteFirstShare.Collect(ch)
		close(ch)
	}()
	shares := map[string]float64{}
	for m := range ch {
		var d dto.Metric
		if err := m.Write(&d); err != nil {
			t.Fatal(err)
		}
		labels := map[string]string{}
		for _, l := range d.GetLabel() {
			labels[l.GetName()] = l.GetValue()
		}
		if labels["chain"] == "bnb" && labels["region"] == region {
			shares[labels["aggregator"]] = d.GetGauge().GetValue()
		}
	}
	return shares
}

func completeBNBReport() tradeReport {
	return testReport([]flexFloat{449.7}, 100, signer, "PancakeSwap V3", "buy")
}

func venuelessBNBReport() tradeReport {
	return testReport([]flexFloat{449.7}, 100, signer, "", "buy")
}

func winnersOf(hist []raceResult) [][]string {
	out := make([][]string, 0, len(hist))
	for _, h := range hist {
		out = append(out, h.winners)
	}
	return out
}

func playCodexOKX(b *raceBook, region, hash string, okx tradeReport) {
	playRace(b, region, hash, time.Now(), venuelessBNBReport(), okx)
}

func playRace(b *raceBook, region, hash string, t0 time.Time, codex, okx tradeReport) {
	b.observe("codex", "bnb", region, hash, t0, 0)
	b.report("codex", "bnb", region, hash, t0, codex)
	b.observe("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), 0)
	b.report("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), okx)
	b.resolve(t0.Add(raceWindow + time.Second))
}

func TestCompleteRace(t *testing.T) {
	const hash = "0xe1967493267effb53cd9bb234d0ef1a9a7433e93f8d3147eb5831f617b3f70aa"
	stub := venuelessBNBReport()
	cases := []struct {
		name         string
		play         func(b *raceBook, t0 time.Time)
		wantRaw      string
		wantComplete []string
	}{
		{
			name: "venueless_first",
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
			name: "late_complete_report",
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
			name: "no_complete_report",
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

func TestCompleteRace_LosersPublishedAtZero(t *testing.T) {
	const hash = "0xc7d5deaf91b8b92a2c8efd18953ca464f822f9760a9170ddd42e654d8d766a0f"
	const region = "complete-share-test"
	withPoolTrades(t, func(p *refClock) { p.observe("bnb", hash, time.Now()) })
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx", "birdeye")
	t0 := time.Now()
	b.observe("codex", "bnb", region, hash, t0, 0)
	b.report("codex", "bnb", region, hash, t0, venuelessBNBReport())
	b.observe("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), 0)
	b.report("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), completeBNBReport())
	b.observe("birdeye", "bnb", region, hash, t0.Add(60*time.Millisecond), 0)
	b.report("birdeye", "bnb", region, hash, t0.Add(60*time.Millisecond), completeBNBReport())
	b.resolve(t0.Add(raceWindow + time.Second))

	got := publishedShares(t, region)
	want := map[string]float64{"codex": 0, "okx": 100, "birdeye": 0}
	if len(got) != len(want) {
		t.Errorf("published shares = %v, want %v", got, want)
	}
	for a, w := range want {
		if v, ok := got[a]; !ok || v != w {
			t.Errorf("head_lag_complete_first_share_pct{aggregator=%q} = %v (published %v), want %v", a, v, ok, w)
		}
	}
	if got := testutil.ToFloat64(headLagReportVerdict.WithLabelValues("codex", "bnb", region, "missing_venue")); got != 1 {
		t.Errorf("codex missing_venue verdicts = %v, want 1", got)
	}
}

func TestCompleteShare_KeptOnRaceWithoutWinner(t *testing.T) {
	const region = "complete-keep-test"
	const won, bare = "0x11", "0x12"
	withPoolTrades(t, func(p *refClock) {
		p.observe("bnb", won, time.Now())
		p.observe("bnb", bare, time.Now())
	})
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx")

	playCodexOKX(b, region, won, completeBNBReport())
	playCodexOKX(b, region, bare, venuelessBNBReport())

	got := publishedShares(t, region)
	if got["okx"] != 100 || len(got) != 2 {
		t.Errorf("published shares = %v, want okx 100 and codex 0 kept after a race nobody completed", got)
	}
}

func TestCompleteShare_ExpiresOnRaceWithoutWinner(t *testing.T) {
	const region = "complete-expiry-test"
	const won, bare = "0x01", "0x02"
	withPoolTrades(t, func(p *refClock) {
		p.observe("bnb", won, time.Now())
		p.observe("bnb", bare, time.Now())
	})
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx")

	playCodexOKX(b, region, won, completeBNBReport())
	b.complete.history["bnb|"+region][0].at = time.Now().Add(-raceShareSpan - time.Hour)
	playCodexOKX(b, region, bare, venuelessBNBReport())

	if got := publishedShares(t, region); len(got) != 0 {
		t.Errorf("published shares = %v after a day without a complete race, want none", got)
	}
}

func TestCompleteShare_ExpiresWithoutScoredRaces(t *testing.T) {
	const region = "complete-idle-test"
	const won = "0x21"
	withPoolTrades(t, func(p *refClock) { p.observe("bnb", won, time.Now()) })
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx")

	playCodexOKX(b, region, won, completeBNBReport())
	if got := publishedShares(t, region); got["okx"] != 100 {
		t.Fatalf("published shares = %v, want okx 100 after its win", got)
	}
	b.resolve(time.Now().Add(raceShareSpan + time.Hour))

	if got := publishedShares(t, region); len(got) != 0 {
		t.Errorf("published shares = %v a day after the last scored race, want none", got)
	}
}

func TestCompleteShare_ExpiresOldestRace(t *testing.T) {
	const region = "complete-partial-expiry-test"
	const okxWon, codexWon = "0x22", "0x23"
	withPoolTrades(t, func(p *refClock) {
		p.observe("bnb", okxWon, time.Now())
		p.observe("bnb", codexWon, time.Now())
	})
	b := newTestBook()
	trustMakers(b, "bnb", "codex", "okx")
	playRace(b, region, okxWon, time.Now(), venuelessBNBReport(), completeBNBReport())
	playRace(b, region, codexWon, time.Now(), completeBNBReport(), venuelessBNBReport())
	b.complete.history["bnb|"+region][0].at = time.Now().Add(-raceShareSpan - time.Hour)
	b.resolve(time.Now())

	if got := publishedShares(t, region); got["codex"] != 100 || got["okx"] != 0 || len(got) != 2 {
		t.Errorf("published shares = %v, want codex 100, okx 0", got)
	}
}

func TestRace_BookFullCountedPerArrival(t *testing.T) {
	b := newTestBook()
	for i := range raceMaxOpen {
		b.entries[raceKey("bookfull", "r", string(rune(i)))] = &raceEntry{}
	}
	voided := headLagRacesVoided.WithLabelValues("bookfull", "book_full")
	before := testutil.ToFloat64(voided)

	b.observe("okx", "bookfull", "r", "0x41", time.Now(), 0)
	b.observe("codex", "bookfull", "r", "0x41", time.Now(), 0)
	if got := testutil.ToFloat64(voided) - before; got != 2 {
		t.Errorf("book_full voids = %v after two arrivals, want 2", got)
	}
	b.report("okx", "bookfull", "r", "0x41", time.Now(), completeBNBReport())
	if got := testutil.ToFloat64(voided) - before; got != 2 {
		t.Errorf("book_full voids = %v after a report, want 2", got)
	}
}

func TestRace_ReportOpensEntry(t *testing.T) {
	const region = "report-opens-test"
	const hash = "0x31"
	withPoolTrades(t, func(p *refClock) { p.observe("bnb", hash, time.Now()) })
	b := newTestBook()
	t0 := time.Now()
	verdicts := headLagReportVerdict.WithLabelValues("codex", "bnb", region, string(rejectMissingVenue))
	before := testutil.ToFloat64(verdicts)
	b.report("codex", "bnb", region, hash, t0.Add(-200*time.Millisecond), venuelessBNBReport())
	b.observe("codex", "bnb", region, hash, t0, 0)
	b.observe("okx", "bnb", region, hash, t0.Add(40*time.Millisecond), 0)
	b.resolve(t0.Add(raceWindow + time.Second))

	if got := testutil.ToFloat64(headLagSeconds.WithLabelValues("okx", "bnb", region)); got < 0.039 || got > 0.041 {
		t.Errorf("okx lag = %vs, want 0.04 s behind codex", got)
	}
	if got := testutil.ToFloat64(verdicts) - before; got != 1 {
		t.Errorf("codex verdicts = %v, want its report judged once", got)
	}
}

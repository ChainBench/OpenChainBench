package venue

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestGainsMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/trading-variables": "gains_trading_variables.json",
		"/charts":            "gains_charts.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewGains(srv.Client(), srv.URL, srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"MATIC/USD", "USD/JPY", "XAU/USD"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want delisted, non-USD and non-crypto pairs left out", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, BAT and BTCDEGEN", len(got))
	}
	btc := got["BTC/USD"]
	if !near(btc.MarkUsd, 47816.124) || btc.OpenInterestUsd != nil || btc.Funding != nil ||
		!near(btc.OpenInterestSplit.LongUsd, 158860.65284929555) ||
		!near(btc.OpenInterestSplit.ShortUsd, 145341.10931889724) {
		t.Fatalf("BTC = %+v, want both sides summed over every collateral in USD", btc)
	}
	if btc.Carry.IntervalHours != 1 || !near(btc.Carry.LongRate, 1.1885293960416e-05) ||
		!near(btc.Carry.ShortRate, -5.043063718620792e-06) {
		t.Fatalf(
			"BTC carry = %+v, want longs paying funding and borrow, shorts paid x L/S",
			*btc.Carry,
		)
	}
	degen := got["BTCDEGEN/USD"]
	if degen.Symbol != "BTC" || degen.UnitsPerContract != 1 || degen.Carry != nil {
		t.Fatalf("BTCDEGEN = %+v, want BTC and no carry on the v1 borrowing model", degen)
	}
}

func TestGainsFundingProjection(t *testing.T) {
	t.Parallel()
	lastUpdate := time.Unix(1_700_000_000, 0)
	year := 365 * 24 * time.Hour
	cases := []struct {
		name      string
		elapsed   time.Duration
		theta     string
		long      float64
		short     float64
		apr       bool
		wantLong  float64
		wantShort float64
	}{
		{"below theta keeps the stored rate", 24 * time.Hour, "1000", 6, 4, false, 0, 0},
		{"drifts with the skew", year / 4, "0", 6, 4, false, 0.005, -0.005},
		{"stops at the cap", year, "0", 6, 4, false, 0.01, -0.01},
		{"shorts heavier pay longs", year / 4, "0", 4, 6, false, -0.005, 0.005},
		{"shorts heavier stop at the cap", year, "0", 4, 6, false, -0.01, 0.01},
		{"longs paid times S/L", year / 4, "0", 4, 6, true, -0.0075, 0.005},
		{"S/L multiplier capped at 100", year / 4, "0", 0.01, 6, true, -1, 0.01},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			f := gainsFunding{
				params: gainsFundingParams{
					SkewCoefficientPerYear:     "100000000000000000000000000",
					AbsoluteVelocityPerYearCap: "100000000",
					AbsoluteRatePerSecondCap:   "10000000000",
					ThetaThresholdUsd:          c.theta,
					FundingFeesEnabled:         true,
					AprMultiplierEnabled:       c.apr,
				},
				data: gainsFundingData{
					LastFundingRatePerSecondP: "0",
					LastFundingUpdateTs:       "1700000000",
				},
				longTokens: c.long, shortTokens: c.short, price: 100,
			}
			n := numbers{venueSymbol: "X/USD"}
			long, short := f.perSecond(&n, lastUpdate.Add(c.elapsed))
			if n.err != nil || !near(long, c.wantLong) || !near(short, c.wantShort) {
				t.Fatalf("per second = %v/%v (%v), want %v/%v",
					long, short, n.err, c.wantLong, c.wantShort)
			}
		})
	}
}

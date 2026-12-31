package venue

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestGateMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/api/v4/futures/usdt/contracts": "gate_contracts.json",
		"/api/v4/futures/usdt/tickers":   "gate_tickers.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewGate(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{
		"AAL_USDT", "XAU_USDT", "PREDICT_USDT", "MAGIC_USDT", "SRM_USDT",
	} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want crypto perpetuals trading out of pre-market", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, PEPE, BIGTIME", len(got))
	}
	btc := got["BTC_USDT"]
	if !near(*btc.OpenInterestUsd, 339605125*0.0001*47849.8) {
		t.Fatalf("BTC OI = %v, want the long position_size, not total_size (both sides)",
			*btc.OpenInterestUsd)
	}
	if !near(*btc.Volume24HUsd, 3828418263) || !near(btc.Funding.Rate, 0.0000507) ||
		!btc.Funding.NextFundingAt.Equal(time.Unix(1796745600, 0)) {
		t.Fatalf("BTC = %+v, want volume_24h_quote, funding_rate and next apply in seconds", btc)
	}
	pepe := got["PEPE_USDT"]
	if !near(*pepe.OpenInterestUsd, 931245*10000000*0.000003698) ||
		!near(pepe.MarkUsd, 0.000003698) {
		t.Fatalf("PEPE = %+v, want contracts x quanto_multiplier x mark", pepe)
	}
	if got["BIGTIME_USDT"].Funding.IntervalHours != 1 {
		t.Fatalf("BIGTIME funding = %+v, want hourly", *got["BIGTIME_USDT"].Funding)
	}
}

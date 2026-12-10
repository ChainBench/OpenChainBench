package venue

import (
	"context"
	"net/http"
	"testing"
)

func TestGMXMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/markets":         "gmx_markets.json",
		"/markets/tickers": "gmx_tickers.json",
		"/pairs":           "gmx_pairs.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewGMX(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if len(got) != 4 {
		t.Fatalf(
			"got %d markets %v, want the four perpetual pools without swap-only ones",
			len(got),
			got,
		)
	}
	btc := got["BTC/USD [BTC-USDC]"]
	if !near(btc.OpenInterestSplit.LongUsd, 5674598.583793691) ||
		!near(btc.OpenInterestSplit.ShortUsd, 5638003.864678104) || btc.OpenInterestUsd != nil {
		t.Fatalf("BTC = %+v, want each side at the mark and no one-sided figure", btc)
	}
	if btc.Funding != nil || btc.Carry.IntervalHours != 1 ||
		!near(btc.Carry.LongRate, 2.2274065111790495e-05) ||
		!near(btc.Carry.ShortRate, -1.726100738654633e-05) {
		t.Fatalf("BTC carry = %+v, want net rates per hour with the sign of a cost", *btc.Carry)
	}
	if btc.Book != nil || !near(*btc.Volume24HUsd, 73449963.78283855) {
		t.Fatalf("BTC = %+v, want no book on an oracle pool and the perpetual volume", btc)
	}
	pepe := got["kPEPE/USD [PEPE-USDC]"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1 || !near(pepe.MarkUsd, 3.684625e-06) ||
		!near(*pepe.Volume24HUsd, 34.23) {
		t.Fatalf(
			"kPEPE = %+v, want PEPE priced per token with the perpetual volume, not the swap's",
			pepe,
		)
	}
	if got["BTC/USD [TBTC-TBTC]"].Volume24HUsd != nil {
		t.Fatal("TBTC pool has no /pairs row, want its volume absent")
	}
}

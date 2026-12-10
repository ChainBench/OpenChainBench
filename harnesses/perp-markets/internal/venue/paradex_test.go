package venue

import (
	"context"
	"net/http"
	"testing"
)

func TestParadexMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/v1/markets":         "paradex_markets.json",
		"/v1/markets/summary": "paradex_markets_summary.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string {
		if r.URL.Query().Get("asset_kind") != "PERP" {
			return ""
		}
		return files[r.URL.Path]
	})
	markets, err := NewParadex(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, AVAX, kPEPE", len(got))
	}
	btc := got["BTC-USD-PERP"]
	if !near(*btc.OpenInterestUsd, 252.6371/2*47846.86459777) {
		t.Fatalf("BTC OI = %v, want half of the two-sided open_interest", *btc.OpenInterestUsd)
	}
	if btc.Funding.IntervalHours != 8 || !near(btc.Funding.Rate, 0.000086694892) {
		t.Fatalf("BTC funding = %+v, want the rate over its 480-minute period", *btc.Funding)
	}
	if btc.Book == nil || btc.Book.BidUsd != 47837.4 || btc.Book.AskUsd != 47846.9 {
		t.Fatalf("BTC book = %+v, want the summary bid and ask", btc.Book)
	}
	pepe := got["kPEPE-USD-PERP"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1000 ||
		!near(pepe.MarkUsd, 0.00369183/1000) {
		t.Fatalf("kPEPE = %+v, want PEPE priced per token", pepe)
	}
}

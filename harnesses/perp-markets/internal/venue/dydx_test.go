package venue

import (
	"context"
	"net/http"
	"testing"
)

func TestDydxMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, func(r *http.Request) string {
		if r.URL.Path == "/v4/perpetualMarkets" {
			return "dydx_perpetual_markets.json"
		}
		return ""
	})
	markets, err := NewDydx(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if _, ok := got["ETHFI-USD"]; ok || len(got) != 3 {
		t.Fatalf("got %d markets, want BTC, ETH, PEPE without the settled ETHFI", len(got))
	}
	btc := got["BTC-USD"]
	if btc.Symbol != "BTC" || !near(*btc.OpenInterestUsd, 139.7264*47878.01855) {
		t.Fatalf("BTC = %+v, want base-unit OI times the oracle price", btc)
	}
	if btc.Funding.IntervalHours != 1 || !near(btc.Funding.Rate, 0.00000001111111111111) {
		t.Fatalf("BTC funding = %+v, want the hourly nextFundingRate", *btc.Funding)
	}
	if !near(*btc.Volume24HUsd, 812963.7131) || btc.Book != nil {
		t.Fatalf("BTC = %+v, want volume24H in USD and no book", btc)
	}
	if got["PEPE-USD"].UnitsPerContract != 1 || !near(got["PEPE-USD"].MarkUsd, 0.0000036910283064) {
		t.Fatalf("PEPE = %+v, want a per-token contract", got["PEPE-USD"])
	}
}

package venue

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func TestOrderlyMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/v1/public/futures": "orderly_futures.json",
		"/v1/public/info":    "orderly_info.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewOrderly(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"PERP_TRUMP_USDC_mythos", "PERP_ALPIX_USDC_alpix"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want main-book markets only", excluded)
		}
	}
	if len(got) != 5 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000PEPE, DOGE, TRUMP", len(got))
	}
	btc := got["PERP_BTC_USDC"]
	if btc.Symbol != "BTC" || !near(*btc.OpenInterestUsd, 213.00899*47832.1) ||
		!near(*btc.Volume24HUsd, 3955030.375437) || btc.Book != nil {
		t.Fatalf("BTC = %+v, want OI in USD from base units x mark and no book", btc)
	}
	if btc.Funding.IntervalHours != 8 || !near(btc.Funding.Rate, 0.0001) ||
		btc.Funding.NextFundingAt == nil {
		t.Fatalf("BTC funding = %+v, want 0.0001 per 8h from /info", *btc.Funding)
	}
	if hours := got["PERP_TRUMP_USDC"].Funding.IntervalHours; hours != 4 {
		t.Fatalf("TRUMP interval = %v, want 4h from /info", hours)
	}
	pepe := got["PERP_1000PEPE_USDC"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1000 ||
		!near(*pepe.OpenInterestUsd, 5934200*0.0036963) {
		t.Fatalf("1000PEPE = %+v, want PEPE x1000 with OI in USD", pepe)
	}
}

func TestOrderlyUnsuccessfulIsUpstreamStatus(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"success":false,"code":-1000,"message":"busy"}`))
	}))
	t.Cleanup(srv.Close)
	_, err := NewOrderly(srv.Client(), srv.URL).Markets(context.Background())
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeUpstreamStatus {
		t.Fatalf("err = %v, want upstream_status", err)
	}
}

func TestOrderlyBase(t *testing.T) {
	t.Parallel()
	cases := []struct {
		row  orderlyFuture
		base string
	}{
		{orderlyFuture{Symbol: "PERP_BTC_USDC", Status: "ACTIVE"}, "BTC"},
		{orderlyFuture{Symbol: "PERP_ADA_USDC", Status: "ACTIVE", BrokerID: "mythos"}, ""},
		{orderlyFuture{Symbol: "PERP_NEW_USDC", Status: "ACTIVE", IsPreTGE: true}, ""},
		{orderlyFuture{Symbol: "PERP_BTC_USDC", Status: "SUSPENDED"}, ""},
		{orderlyFuture{Symbol: "PERP_BTC_USDT", Status: "ACTIVE"}, ""},
		{orderlyFuture{Symbol: "SPOT_BTC_USDC", Status: "ACTIVE"}, ""},
	}
	for _, c := range cases {
		base, listed := orderlyBase(c.row)
		if base != c.base || listed != (c.base != "") {
			t.Errorf("orderlyBase(%+v) = %q %v, want %q", c.row, base, listed, c.base)
		}
	}
}

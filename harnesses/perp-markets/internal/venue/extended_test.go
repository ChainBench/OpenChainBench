package venue

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func TestExtendedMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, func(r *http.Request) string {
		if r.URL.Path == "/api/v1/info/markets" {
			return "extended_markets.json"
		}
		return ""
	})
	markets, err := NewExtended(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"AAPL_24_5-USD", "PYTH-USD", "SNX-USD", "BTCSPOT-USD"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want active crypto perpetuals only", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000BONK, kDOGS", len(got))
	}
	btc := got["BTC-USD"]
	if !near(*btc.OpenInterestUsd, 11423089.975009) || !near(*btc.Volume24HUsd, 55323677.22402) {
		t.Fatalf("BTC = %+v, want openInterest read as USD, not base units", btc)
	}
	next := time.UnixMilli(1796731200000).UTC()
	if btc.Funding.IntervalHours != 1 || !near(btc.Funding.Rate, 0.000013) ||
		!btc.Funding.NextFundingAt.Equal(next) {
		t.Fatalf("BTC funding = %+v, want hourly 0.000013 due %v", *btc.Funding, next)
	}
	if btc.Book == nil || btc.Book.BidUsd != 47823 || btc.Book.AskUsd != 47824 {
		t.Fatalf("BTC book = %+v, want 47823 / 47824", btc.Book)
	}
	bonk := got["1000BONK-USD"]
	if bonk.Symbol != "BONK" || bonk.UnitsPerContract != 1000 ||
		!near(bonk.MarkUsd, 0.00192838089/1000) {
		t.Fatalf("1000BONK = %+v, want BONK priced per token", bonk)
	}
}

func TestExtendedErrorStatusIsUpstreamStatus(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"status":"ERROR","error":{"code":500,"message":"Internal"}}`))
	}))
	t.Cleanup(srv.Close)
	_, err := NewExtended(srv.Client(), srv.URL).Markets(context.Background())
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeUpstreamStatus {
		t.Fatalf("err = %v, want upstream_status", err)
	}
}

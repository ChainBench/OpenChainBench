package venue

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func TestOstiumMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, func(r *http.Request) string {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/subgraph":
			return "ostium_pairs.json"
		case r.URL.Path == "/prices":
			return "ostium_prices.json"
		}
		return ""
	})
	markets, err := NewOstium(srv.Client(), srv.URL+"/subgraph", srv.URL+"/prices").
		Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if len(got) != 2 {
		t.Fatalf("got %d markets %v, want BTC and ETH: XAU and NVDA are not in the crypto group",
			len(got), got)
	}
	btc := got["BTC/USD"]
	if !near(btc.OpenInterestSplit.LongUsd, 0.955555643112303362*47815.93434) ||
		!near(btc.OpenInterestSplit.ShortUsd, 0.258568008553961174*47815.93434) ||
		btc.OpenInterestUsd != nil || btc.Book == nil || btc.Book.BidUsd >= btc.Book.AskUsd {
		t.Fatalf("BTC = %+v, want token OI at the mid and the feed's bid/ask", btc)
	}
	if btc.Funding != nil || btc.Carry.IntervalHours != 1 ||
		!near(btc.Carry.LongRate, (162065972+951293760)/1e18*14400) ||
		!near(btc.Carry.ShortRate, (951293760-162065972)/1e18*14400) {
		t.Fatalf("BTC carry = %+v, want premium plus and minus the pure rollover over 14400 blocks",
			*btc.Carry)
	}
}

func TestOstiumThrottledSubgraphIsRateLimited(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"error":"Too many requests"}`))
	}))
	t.Cleanup(srv.Close)
	_, err := NewOstium(srv.Client(), srv.URL, srv.URL).Markets(context.Background())
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeRateLimited {
		t.Fatalf("err = %v, want rate_limited", err)
	}
}

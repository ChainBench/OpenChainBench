package venue

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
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
		!near(btc.Carry.LongRate, (162065972+951293760)/1e18*12000) ||
		!near(btc.Carry.ShortRate, (951293760-162065972)/1e18*12000) {
		t.Fatalf("BTC carry = %+v, want premium plus and minus the pure rollover over 12000 blocks",
			*btc.Carry)
	}
}

func ostiumPairJSON(
	from string,
	negativeAllowed bool,
	longOI, maxFundingFeePerBlock string,
) string {
	return fmt.Sprintf(`{"from":%q,"to":"USD","group":{"name":"crypto"},"brokerPremium":"1000000000",`+
		`"isNegativeRolloverAllowed":%t,"lastRolloverLongPure":"3000000000",`+
		`"longOI":%q,"shortOI":"1","maxFundingFeePerBlock":%q}`,
		from, negativeAllowed, longOI, maxFundingFeePerBlock)
}

func serveOstium(t *testing.T, status int, body string) *Ostium {
	t.Helper()
	prices, err := os.ReadFile(filepath.Join("testdata", "ostium_prices.json"))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/prices" {
			_, _ = w.Write(prices)
			return
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return NewOstium(srv.Client(), srv.URL+"/subgraph", srv.URL+"/prices")
}

func ostiumPairs(pairs ...string) string {
	return `{"data":{"pairs":[` + strings.Join(pairs, ",") + `]}}`
}

func TestOstium_Failures(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		status int
		body   string
		want   snapshot.FetchErrorCode
	}{
		{
			name:   "throttled",
			status: http.StatusTooManyRequests,
			body:   `{"error":"Too many requests"}`,
			want:   snapshot.FetchErrorCodeRateLimited,
		},
		{
			name:   "graphql error",
			status: http.StatusOK,
			body:   `{"errors":[{"message":"indexing error"}]}`,
			want:   snapshot.FetchErrorCodeUpstreamStatus,
		},
		{
			name:   "funding enabled",
			status: http.StatusOK,
			body:   ostiumPairs(ostiumPairJSON("BTC", true, "1", "1000")),
			want:   snapshot.FetchErrorCodeDecode,
		},
		{
			name:   "negative open interest",
			status: http.StatusOK,
			body:   ostiumPairs(ostiumPairJSON("BTC", true, "-1", "0")),
			want:   snapshot.FetchErrorCodeDecode,
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			_, err := serveOstium(t, c.status, c.body).Markets(context.Background())
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != c.want {
				t.Fatalf("err = %v, want %s", err, c.want)
			}
		})
	}
}

func TestOstium_RolloverClamp(t *testing.T) {
	t.Parallel()
	body := ostiumPairs(
		ostiumPairJSON("BTC", false, "1", "0"),
		ostiumPairJSON("ETH", true, "1", "0"),
	)
	markets, err := serveOstium(t, http.StatusOK, body).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if btc := got["BTC/USD"].Carry; btc == nil || btc.ShortRate != 0 {
		t.Fatalf("BTC carry = %+v, want shorts receiving nothing", btc)
	}
	if eth := got["ETH/USD"].Carry; eth == nil || !near(eth.ShortRate, -2e9/1e18*12000) {
		t.Fatalf("ETH carry = %+v, want shorts receiving the negative rollover", eth)
	}
}

package venue

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func serveFixtures(t *testing.T, route func(r *http.Request) string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := route(r)
		if name == "" {
			http.NotFound(w, r)
			return
		}
		body, err := os.ReadFile(filepath.Join("testdata", name))
		if err != nil {
			t.Errorf("fixture %s: %v", name, err)
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func bySymbol(t *testing.T, markets []snapshot.Market) map[string]snapshot.Market {
	t.Helper()
	out := make(map[string]snapshot.Market, len(markets))
	for _, m := range markets {
		if _, dup := out[m.VenueSymbol]; dup {
			t.Fatalf("venue symbol %s listed twice", m.VenueSymbol)
		}
		out[m.VenueSymbol] = m
	}
	return out
}

func near(got, want float64) bool { return math.Abs(got-want) <= 1e-9*math.Max(1, math.Abs(want)) }

func TestHyperliquidMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, func(r *http.Request) string {
		if r.Method == http.MethodPost && r.URL.Path == "/info" {
			return "hyperliquid_meta_and_asset_ctxs.json"
		}
		return ""
	})
	markets, err := NewHyperliquid(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if len(got) != 3 {
		t.Fatalf("got %d markets, want BTC, ETH, kPEPE without the delisted asset", len(got))
	}
	btc := got["BTC"]
	if !near(*btc.OpenInterestUsd, 46366.0646000001*47655.0) || btc.Book != nil {
		t.Fatalf("BTC = %+v, want OI in USD from contracts x mark and no book", btc)
	}
	if btc.Funding.IntervalHours != 1 || !near(btc.Funding.Rate, 0.0000125) {
		t.Fatalf("BTC funding = %+v, want hourly 0.0000125", *btc.Funding)
	}
	pepe := got["kPEPE"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1000 ||
		!near(pepe.MarkUsd, 0.003672/1000) {
		t.Fatalf("kPEPE = %+v, want PEPE priced per token", pepe)
	}
}

func TestBinanceMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/fapi/v1/exchangeInfo":      "binance_exchange_info.json",
		"/fapi/v1/premiumIndex":      "binance_premium_index.json",
		"/fapi/v1/fundingInfo":       "binance_funding_info.json",
		"/fapi/v1/ticker/24hr":       "binance_ticker_24hr.json",
		"/fapi/v1/ticker/bookTicker": "binance_book_ticker.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewBinance(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"BTCUSDC", "BTCUSDT_261225", "XAUUSDT"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want USDT perpetuals only", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000PEPE, XTZ", len(got))
	}
	if got["XTZUSDT"].Funding.IntervalHours != 4 || got["BTCUSDT"].Funding.IntervalHours != 8 {
		t.Fatalf("intervals XTZ=%v BTC=%v, want 4h from fundingInfo and 8h default",
			got["XTZUSDT"].Funding.IntervalHours, got["BTCUSDT"].Funding.IntervalHours)
	}
	pepe := got["1000PEPEUSDT"]
	if pepe.Symbol != "PEPE" || pepe.Book == nil || pepe.Book.BidUsd >= pepe.Book.AskUsd ||
		pepe.Book.AskUsd > pepe.MarkUsd*1.01 {
		t.Fatalf("1000PEPE = %+v, want PEPE with a per-token book", pepe)
	}
	if got["BTCUSDT"].OpenInterestUsd != nil || got["BTCUSDT"].Funding.NextFundingAt == nil {
		t.Fatalf("BTC = %+v, want no OI (no bulk endpoint) and a next funding time", got["BTCUSDT"])
	}
}

func TestBybitMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, func(r *http.Request) string {
		switch {
		case r.URL.Path == "/v5/market/tickers":
			return "bybit_tickers.json"
		case r.URL.Path == "/v5/market/instruments-info" && r.URL.Query().Get("cursor") == "page2":
			return "bybit_instruments_page2.json"
		case r.URL.Path == "/v5/market/instruments-info":
			return "bybit_instruments_page1.json"
		}
		return ""
	})
	markets, err := NewBybit(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if _, ok := got["AAPLUSDT"]; ok {
		t.Error("AAPLUSDT published, want stock perpetuals (symbolType stock) left out")
	}
	if len(got) != 4 {
		t.Fatalf(
			"got %d markets %v, want the four USDT perpetuals across both instrument pages",
			len(got),
			got,
		)
	}
	if !near(*got["BTCUSDT"].OpenInterestUsd, 1661967993.03) {
		t.Fatalf(
			"BTC OI = %v, want the one-sided singleOpenInterestValue",
			*got["BTCUSDT"].OpenInterestUsd,
		)
	}
	shib := got["SHIB1000USDT"]
	if shib.Symbol != "SHIB" || shib.UnitsPerContract != 1000 {
		t.Fatalf("SHIB1000 = %+v, want SHIB x1000", shib)
	}
}

func TestBybit_RetCode(t *testing.T) {
	t.Parallel()
	cases := []struct {
		body string
		want snapshot.FetchErrorCode
	}{
		{`{"retCode":10006,"retMsg":"Too many visits"}`, snapshot.FetchErrorCodeRateLimited},
		{`{"retCode":10018,"retMsg":"IP rate limit"}`, snapshot.FetchErrorCodeRateLimited},
		{`{"retCode":10001,"retMsg":"params error"}`, snapshot.FetchErrorCodeUpstreamStatus},
	}
	for _, c := range cases {
		t.Run(c.body, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					_, _ = w.Write([]byte(c.body))
				}),
			)
			t.Cleanup(srv.Close)
			_, err := NewBybit(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != c.want {
				t.Fatalf("err = %v, want %s", err, c.want)
			}
		})
	}
}

func TestBybit_CursorCycle(t *testing.T) {
	t.Parallel()
	next := map[string]string{"": "A", "A": "B", "B": "A"}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cursor := next[r.URL.Query().Get("cursor")]
		_, _ = fmt.Fprintf(w, `{"retCode":0,"result":{"list":[],"nextPageCursor":%q}}`, cursor)
	}))
	t.Cleanup(srv.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err := NewBybit(srv.Client(), srv.URL).Markets(ctx)
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
		t.Fatalf("err = %v, want decode", err)
	}
}

func TestFetchErrorCodes(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		status int
		body   string
		slow   bool
		moved  bool
		closed bool
		want   snapshot.FetchErrorCode
	}{
		{name: "429", status: http.StatusTooManyRequests, want: snapshot.FetchErrorCodeRateLimited},
		{name: "418 ban", status: http.StatusTeapot, want: snapshot.FetchErrorCodeRateLimited},
		{
			name:   "502 on a /v5/ path",
			status: http.StatusBadGateway,
			want:   snapshot.FetchErrorCodeUpstreamStatus,
		},
		{
			name:   "html body",
			status: http.StatusOK,
			body:   "<html>",
			want:   snapshot.FetchErrorCodeDecode,
		},
		{name: "slow", slow: true, want: snapshot.FetchErrorCodeTimeout},
		{name: "redirect", moved: true, want: snapshot.FetchErrorCodeUpstreamStatus},
		{name: "connection refused", closed: true, want: snapshot.FetchErrorCodeUnreachable},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					if c.slow {
						<-r.Context().Done()
						return
					}
					if c.moved && r.URL.Path != "/moved" {
						http.Redirect(w, r, "/moved", http.StatusFound)
						return
					}
					if c.moved {
						_, _ = w.Write([]byte(`{}`))
						return
					}
					w.WriteHeader(c.status)
					_, _ = w.Write([]byte(c.body))
				}),
			)
			t.Cleanup(srv.Close)
			if c.closed {
				srv.Close()
			}
			deadline := 5 * time.Second
			if c.slow {
				deadline = 50 * time.Millisecond
			}
			ctx, cancel := context.WithTimeout(context.Background(), deadline)
			defer cancel()
			var out any
			err := getJSON(ctx, NewClient(), srv.URL+"/v5/market/tickers", &out)
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != c.want {
				t.Fatalf("err = %v, want %s", err, c.want)
			}
		})
	}
}

func TestHyperliquid_UnparsableNumber(t *testing.T) {
	t.Parallel()
	for _, raw := range []string{"n/a", "NaN", "Infinity", "-Inf"} {
		t.Run(raw, func(t *testing.T) {
			t.Parallel()
			srv := httptest.NewServer(
				http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					_, _ = fmt.Fprintf(w, `[{"universe":[{"name":"BTC"}]},`+
						`[{"funding":"0.0001","openInterest":%q,"dayNtlVlm":"1","markPx":"100"}]]`,
						raw)
				}),
			)
			t.Cleanup(srv.Close)
			_, err := NewHyperliquid(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
				t.Fatalf("err = %v, want decode", err)
			}
		})
	}
}

type marketLister interface {
	Markets(ctx context.Context) ([]snapshot.Market, error)
}

func TestUnparsableRow_FailsVenue(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		venue  func(*http.Client, string) marketLister
		bodies map[string]string
	}{
		{
			name: "binance",
			venue: func(c *http.Client, u string) marketLister {
				return NewBinance(c, u)
			},
			bodies: map[string]string{
				"/fapi/v1/exchangeInfo": `{"symbols":[{"symbol":"BTCUSDT","baseAsset":"BTC",` +
					`"quoteAsset":"USDT","contractType":"PERPETUAL","status":"TRADING"}]}`,
				"/fapi/v1/premiumIndex": `[{"symbol":"BTCUSDT","markPrice":"NaN",` +
					`"lastFundingRate":"0.0001"}]`,
				"/fapi/v1/fundingInfo":       `[]`,
				"/fapi/v1/ticker/24hr":       `[]`,
				"/fapi/v1/ticker/bookTicker": `[]`,
			},
		},
		{
			name: "bybit",
			venue: func(c *http.Client, u string) marketLister {
				return NewBybit(c, u)
			},
			bodies: map[string]string{
				"/v5/market/instruments-info": `{"retCode":0,"result":{"list":[` +
					`{"symbol":"BTCUSDT","baseCoin":"BTC","quoteCoin":"USDT",` +
					`"contractType":"LinearPerpetual",` +
					`"status":"Trading"}]}}`,
				"/v5/market/tickers": `{"retCode":0,"result":{"list":[` +
					`{"symbol":"BTCUSDT","markPrice":"NaN"}]}}`,
			},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			serve := func(w http.ResponseWriter, r *http.Request) {
				body, ok := c.bodies[r.URL.Path]
				if !ok {
					http.NotFound(w, r)
					return
				}
				_, _ = w.Write([]byte(body))
			}
			srv := httptest.NewServer(http.HandlerFunc(serve))
			t.Cleanup(srv.Close)
			_, err := c.venue(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
				t.Fatalf("err = %v, want decode for the whole venue", err)
			}
		})
	}
}

func TestHyperliquid_UnpublishableRow(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`[{"universe":[{"name":""},{"name":"BTC"}]},[` +
			`{"funding":"0.0001","openInterest":"5","dayNtlVlm":"1","markPx":"100"},` +
			`{"funding":"0.0001","openInterest":"-5","dayNtlVlm":"1","markPx":"100"}]]`))
	}))
	t.Cleanup(srv.Close)
	markets, err := NewHyperliquid(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(markets) != 1 || markets[0].Symbol != "BTC" || markets[0].OpenInterestUsd != nil {
		t.Fatalf("markets = %+v, want BTC alone without open interest", markets)
	}
}

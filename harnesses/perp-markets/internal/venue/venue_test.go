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

	"github.com/mobula/perp-markets/internal/collect"
	"github.com/mobula/perp-markets/internal/snapshot"
	"github.com/mobula/perp-markets/internal/venue/venuetest"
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

func near(got, want float64) bool { return math.Abs(got-want) <= 1e-9*math.Abs(want) }

func TestHyperliquidMarkets(t *testing.T) {
	t.Parallel()
	srv := serveFixtures(t, venuetest.Fixture)
	markets, err := NewHyperliquid(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if len(got) != 3 {
		t.Fatalf("got %d markets, want BTC, ETH, kPEPE without the delisted asset", len(got))
	}
	btc := got["BTC"]
	if !near(*btc.OpenInterestUsd, 46366.0646000001/2*47655.0) || btc.Book != nil {
		t.Fatalf("BTC = %+v, want one side: half the two-sided contracts x mark, no book", btc)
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
	srv := serveFixtures(t, venuetest.Fixture)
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
		t.Fatalf(
			"intervals XTZ=%v BTC=%v, want 4h from fundingInfo and 8h when fundingInfo omits BTC",
			got["XTZUSDT"].Funding.IntervalHours,
			got["BTCUSDT"].Funding.IntervalHours,
		)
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
	srv := serveFixtures(t, venuetest.Fixture)
	markets, err := NewBybit(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if _, ok := got["AAPLUSDT"]; ok {
		t.Error("AAPLUSDT published, want stock perpetuals (symbolType stock) left out")
	}
	if got["AIGENSYNUSDT"].Symbol != "AIGENSYN" {
		t.Error("AIGENSYNUSDT missing, want innovation-zone perpetuals published as crypto")
	}
	if len(got) != 5 {
		t.Fatalf(
			"got %d markets %v, want the five USDT perpetuals across both instrument pages",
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

func TestBybit_MissingSymbolType(t *testing.T) {
	t.Parallel()
	bodies := bybitOneRow("100", "0.0001")
	bodies["/v5/market/instruments-info"] = `{"retCode":0,"result":{"list":[` +
		`{"symbol":"AAPLUSDT","baseCoin":"AAPL","quoteCoin":"USDT",` +
		`"contractType":"LinearPerpetual","status":"Trading"}]}}`
	srv := serveBodies(t, bodies)

	_, err := NewBybit(srv.Client(), srv.URL).Markets(context.Background())

	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
		t.Fatalf("err = %v, want decode when instruments carry no symbolType", err)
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

func hyperliquidOneRow(openInterest string) map[string]string {
	return map[string]string{
		"/info": `[{"universe":[{"name":"BTC"}]},` +
			`[{"funding":"0.0001","openInterest":"` + openInterest +
			`","dayNtlVlm":"1","markPx":"100"}]]`,
	}
}

func binanceOneRow(markPrice, fundingRate string) map[string]string {
	return map[string]string{
		"/fapi/v1/exchangeInfo": `{"symbols":[{"symbol":"BTCUSDT","baseAsset":"BTC",` +
			`"quoteAsset":"USDT","contractType":"PERPETUAL","status":"TRADING"}]}`,
		"/fapi/v1/premiumIndex": `[{"symbol":"BTCUSDT","markPrice":"` + markPrice +
			`","lastFundingRate":"` + fundingRate + `"}]`,
		"/fapi/v1/fundingInfo":       `[]`,
		"/fapi/v1/ticker/24hr":       `[]`,
		"/fapi/v1/ticker/bookTicker": `[]`,
	}
}

func bybitOneRow(markPrice, fundingRate string) map[string]string {
	return map[string]string{
		"/v5/market/instruments-info": `{"retCode":0,"result":{"list":[` +
			`{"symbol":"BTCUSDT","baseCoin":"BTC","quoteCoin":"USDT",` +
			`"contractType":"LinearPerpetual","status":"Trading","symbolType":""}]}}`,
		"/v5/market/tickers": `{"retCode":0,"result":{"list":[{"symbol":"BTCUSDT",` +
			`"markPrice":"` + markPrice + `","fundingRate":"` + fundingRate +
			`","fundingIntervalHour":"8"}]}}`,
	}
}

func serveBodies(t *testing.T, bodies map[string]string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, ok := bodies[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestUnparsableRow_FailsVenue(t *testing.T) {
	t.Parallel()
	hyperliquid := func(c *http.Client, u string) collect.Source { return NewHyperliquid(c, u) }
	binance := func(c *http.Client, u string) collect.Source { return NewBinance(c, u) }
	bybit := func(c *http.Client, u string) collect.Source { return NewBybit(c, u) }
	cases := []struct {
		name   string
		venue  func(*http.Client, string) collect.Source
		bodies map[string]string
	}{
		{"hyperliquid open interest n/a", hyperliquid, hyperliquidOneRow("n/a")},
		{"hyperliquid open interest NaN", hyperliquid, hyperliquidOneRow("NaN")},
		{"hyperliquid open interest Infinity", hyperliquid, hyperliquidOneRow("Infinity")},
		{"binance mark NaN", binance, binanceOneRow("NaN", "0.0001")},
		{"binance funding rate Infinity", binance, binanceOneRow("100", "Infinity")},
		{"bybit mark NaN", bybit, bybitOneRow("NaN", "0.0001")},
		{"bybit funding rate n/a", bybit, bybitOneRow("100", "n/a")},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			srv := serveBodies(t, c.bodies)
			_, err := c.venue(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
				t.Fatalf("err = %v, want decode for the whole venue", err)
			}
		})
	}
}

func TestUnpublishableFields_LeftOut(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name        string
		venue       func(*http.Client, string) collect.Source
		bodies      map[string]string
		keep        string
		wantFunding bool
	}{
		{
			name:  "hyperliquid",
			venue: func(c *http.Client, u string) collect.Source { return NewHyperliquid(c, u) },
			bodies: map[string]string{
				"/info": `[{"universe":[{"name":""},{"name":"BTC"},{"name":"ZERO"}]},[` +
					`{"funding":"0.0001","openInterest":"5","dayNtlVlm":"1","markPx":"100"},` +
					`{"funding":"0.0001","openInterest":"-5","dayNtlVlm":"-1","markPx":"100"},` +
					`{"funding":"0.0001","openInterest":"5","dayNtlVlm":"1","markPx":"0"}]]`,
			},
			keep:        "BTC",
			wantFunding: true,
		},
		{
			name:  "binance",
			venue: func(c *http.Client, u string) collect.Source { return NewBinance(c, u) },
			bodies: map[string]string{
				"/fapi/v1/exchangeInfo": `{"symbols":[` +
					`{"symbol":"BTCUSDT","baseAsset":"BTC","quoteAsset":"USDT",` +
					`"contractType":"PERPETUAL","status":"TRADING"},` +
					`{"symbol":"ZEROUSDT","baseAsset":"ZERO","quoteAsset":"USDT",` +
					`"contractType":"PERPETUAL","status":"TRADING"},` +
					`{"symbol":"OLDUSDT","baseAsset":"OLD","quoteAsset":"USDT",` +
					`"contractType":"PERPETUAL","status":"SETTLING"}]}`,
				"/fapi/v1/premiumIndex": `[` +
					`{"symbol":"BTCUSDT","markPrice":"100","lastFundingRate":"0.0001"},` +
					`{"symbol":"ZEROUSDT","markPrice":"0","lastFundingRate":"0.0001"},` +
					`{"symbol":"OLDUSDT","markPrice":"5","lastFundingRate":"0.0001"}]`,
				"/fapi/v1/fundingInfo": `[]`,
				"/fapi/v1/ticker/24hr": `[{"symbol":"BTCUSDT","quoteVolume":"-5"}]`,
				"/fapi/v1/ticker/bookTicker": `[` +
					`{"symbol":"BTCUSDT","bidPrice":"101","askPrice":"100"}]`,
			},
			keep:        "BTCUSDT",
			wantFunding: true,
		},
		{
			name:  "bybit",
			venue: func(c *http.Client, u string) collect.Source { return NewBybit(c, u) },
			bodies: map[string]string{
				"/v5/market/instruments-info": `{"retCode":0,"result":{"list":[` +
					`{"symbol":"BTCUSDT","baseCoin":"BTC","quoteCoin":"USDT",` +
					`"contractType":"LinearPerpetual","status":"Trading","symbolType":""},` +
					`{"symbol":"ZEROUSDT","baseCoin":"ZERO","quoteCoin":"USDT",` +
					`"contractType":"LinearPerpetual","status":"Trading","symbolType":""},` +
					`{"symbol":"NEWUSDT","baseCoin":"NEW","quoteCoin":"USDT",` +
					`"contractType":"LinearPerpetual","status":"PreLaunch","symbolType":""}]}}`,
				"/v5/market/tickers": `{"retCode":0,"result":{"list":[` +
					`{"symbol":"BTCUSDT","markPrice":"100","bid1Price":"101","ask1Price":"100",` +
					`"singleOpenInterestValue":"-1","turnover24h":"-1",` +
					`"fundingRate":"0.0001","fundingIntervalHour":"0"},` +
					`{"symbol":"ZEROUSDT","markPrice":"0"},` +
					`{"symbol":"NEWUSDT","markPrice":"5"}]}}`,
			},
			keep: "BTCUSDT",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			srv := serveBodies(t, c.bodies)
			markets, err := c.venue(srv.Client(), srv.URL).Markets(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if len(markets) != 1 || markets[0].VenueSymbol != c.keep {
				t.Fatalf("markets = %+v, want %s alone", markets, c.keep)
			}
			m := markets[0]
			if m.Book != nil || m.OpenInterestUsd != nil || m.Volume24HUsd != nil {
				t.Fatalf("%s = %+v, want no crossed book, negative OI or volume", c.keep, m)
			}
			if (m.Funding != nil) != c.wantFunding {
				t.Fatalf("%s funding = %+v, want present=%v", c.keep, m.Funding, c.wantFunding)
			}
		})
	}
}

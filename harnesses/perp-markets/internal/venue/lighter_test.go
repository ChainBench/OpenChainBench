package venue

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func TestLighterMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/api/v1/orderBookDetails": "lighter_order_book_details.json",
		"/api/v1/funding-rates":    "lighter_funding_rates.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewLighter(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"RAIL", "OPENAI"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want reduce-only and prelaunch markets left out", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000PEPE and the active ASELS", len(got))
	}
	btc := got["BTC"]
	if !near(*btc.OpenInterestUsd, 1939.92855*47883.2) || btc.Book != nil {
		t.Fatalf("BTC = %+v, want one side (half of open_interest_usd) and no book", btc)
	}
	if btc.Funding.IntervalHours != 1 || !near(btc.Funding.Rate, 9.599999999999999e-05/8) {
		t.Fatalf("BTC funding = %+v, want the 8h feed rate paid hourly", *btc.Funding)
	}
	if !near(*btc.Volume24HUsd, 1060919619.989086) {
		t.Fatalf("BTC volume = %v, want daily_quote_token_volume", *btc.Volume24HUsd)
	}
	pepe := got["1000PEPE"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1000 ||
		!near(pepe.MarkUsd, 0.003697/1000) {
		t.Fatalf("1000PEPE = %+v, want PEPE priced per token", pepe)
	}
	if got["ASELS"].Funding != nil {
		t.Fatalf("ASELS funding = %+v, want absent without a lighter rate", *got["ASELS"].Funding)
	}
}

func TestLighterOpenInterestEncodings(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name         string
		openInterest string
		wantErr      bool
	}{
		{name: "number", openInterest: `2.5`},
		{name: "string", openInterest: `"2.5"`},
		{name: "not a number", openInterest: `"n/a"`, wantErr: true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			details := `{"code":200,"order_book_details":[{"symbol":"BTC",` +
				`"market_type":"perp","status":"active","funding_premium_multiplier":100,` +
				`"mark_price":"100","open_interest":` + c.openInterest + `}]}`
			serve := func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/api/v1/funding-rates" {
					_, _ = w.Write([]byte(`{"code":200,"funding_rates":[]}`))
					return
				}
				_, _ = w.Write([]byte(details))
			}
			srv := httptest.NewServer(http.HandlerFunc(serve))
			t.Cleanup(srv.Close)
			markets, err := NewLighter(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			if c.wantErr {
				if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
					t.Fatalf("err = %v, want decode", err)
				}
				return
			}
			if err != nil || len(markets) != 1 || !near(*markets[0].OpenInterestUsd, 250) {
				t.Fatalf("markets = %+v, err = %v, want 2.5 BTC at 100 = 250 USD", markets, err)
			}
		})
	}
}

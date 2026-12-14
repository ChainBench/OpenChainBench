package venue

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/mobula/perp-markets/internal/snapshot"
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
	if len(got) != 5 {
		t.Fatalf("got %d markets, want BTC, ETH, AVAX, kPEPE, DOGE", len(got))
	}
	if _, listed := got["SOL-USD-PERP"]; listed {
		t.Fatal("SOL-USD-PERP settles in ETH, want it left out")
	}
	if doge := got["DOGE-USD-PERP"]; doge.Funding == nil || doge.Funding.IntervalHours != 1 {
		t.Fatalf("DOGE funding = %+v, want its 60-minute period", doge.Funding)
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

func TestParadex_FundingWithoutInterval(t *testing.T) {
	t.Parallel()
	catalog := `{"results":[{"symbol":"BTC-USD-PERP","base_currency":"BTC",` +
		`"quote_currency":"USD","settlement_currency":"USDC","asset_kind":"PERP"}]}`
	summary := `{"results":[{"symbol":"BTC-USD-PERP","mark_price":"47846.8",` +
		`"open_interest":"252.6","funding_rate":"0.00008"%s}]}`
	cases := map[string]string{
		"absent": "",
		"zero":   `,"funding_interval_minutes":0`,
	}
	for name, interval := range cases {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			handler := func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/v1/markets" {
					_, _ = w.Write([]byte(catalog))
					return
				}
				_, _ = fmt.Fprintf(w, summary, interval)
			}
			srv := httptest.NewServer(http.HandlerFunc(handler))
			t.Cleanup(srv.Close)
			_, err := NewParadex(srv.Client(), srv.URL).Markets(context.Background())
			var fe *FetchError
			if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
				t.Fatalf("err = %v, want decode", err)
			}
		})
	}
}

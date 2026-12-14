package venue

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/snapshot"
)

func okxFixtures() map[string]string {
	return map[string]string{
		"/api/v5/public/instruments":   "okx_instruments.json",
		"/api/v5/market/tickers":       "okx_tickers.json",
		"/api/v5/public/mark-price":    "okx_mark_price.json",
		"/api/v5/public/open-interest": "okx_open_interest.json",
		"/api/v5/public/funding-rate":  "okx_funding_rate.json",
	}
}

func TestOKXMarkets(t *testing.T) {
	t.Parallel()
	files := okxFixtures()
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewOKX(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{
		"BTC-USD-SWAP", "AAPL-USDT-SWAP", "XAU-USDT-SWAP", "OPENAI-USDT-SWAP",
		"MAGIC-USDT-SWAP", "MEGA-USDT-SWAP",
	} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want USDT crypto perpetuals in normal trading only", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, PEPE, AZTEC", len(got))
	}
	btc := got["BTC-USDT-SWAP"]
	if !near(*btc.OpenInterestUsd, 1541421528.38135447359165) ||
		!near(*btc.Volume24HUsd, 186802.2517*47853.3) {
		t.Fatalf("BTC = %+v, want oiUsd and base volume x last", btc)
	}
	if btc.Funding.IntervalHours != 8 || !near(btc.Funding.Rate, 0.0000028228359996) ||
		!btc.Funding.NextFundingAt.Equal(time.UnixMilli(1796745600000)) {
		t.Fatalf("BTC funding = %+v, want 8h from fundingTime to nextFundingTime", *btc.Funding)
	}
	aztec := got["AZTEC-USDT-SWAP"]
	if aztec.Funding.IntervalHours != 2 || aztec.OpenInterestUsd != nil {
		t.Fatalf("AZTEC = %+v, want the 2h period since prevFundingTime and no OI", aztec)
	}
	pepe := got["PEPE-USDT-SWAP"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1 || !near(pepe.MarkUsd, 0.0000036975) {
		t.Fatalf("PEPE = %+v, want the price per token whatever ctVal is", pepe)
	}
}

func TestOKXMarkets_EmptyFunding(t *testing.T) {
	t.Parallel()
	files := okxFixtures()
	files["/api/v5/public/funding-rate"] = "okx_funding_rate_empty.json"
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	_, err := NewOKX(srv.Client(), srv.URL).Markets(context.Background())
	var fe *FetchError
	if !errors.As(err, &fe) || fe.Code != snapshot.FetchErrorCodeDecode {
		t.Fatalf("err = %v, want decode when funding lists no instrument", err)
	}
}

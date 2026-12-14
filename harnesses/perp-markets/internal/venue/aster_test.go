package venue

import (
	"context"
	"net/http"
	"testing"
)

func TestAsterMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/fapi/v1/exchangeInfo":      "aster_exchange_info.json",
		"/fapi/v1/premiumIndex":      "aster_premium_index.json",
		"/fapi/v1/fundingInfo":       "aster_funding_info.json",
		"/fapi/v1/ticker/24hr":       "aster_ticker_24hr.json",
		"/fapi/v1/ticker/bookTicker": "aster_book_ticker.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewAster(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"XTENUSDT", "ANTHROPICUSDT", "BTCUSD1", "BTCUSDC"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want trading USDT perpetuals that are not pre-launch", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000PEPE, HYPE", len(got))
	}
	if got["HYPEUSDT"].Funding.IntervalHours != 4 || got["BTCUSDT"].Funding.IntervalHours != 8 {
		t.Fatalf("intervals HYPE=%v BTC=%v, want 4h and 8h from fundingInfo",
			got["HYPEUSDT"].Funding.IntervalHours, got["BTCUSDT"].Funding.IntervalHours)
	}
	btc := got["BTCUSDT"]
	btcVolume := *btc.Volume24HUsd
	if btc.Venue != "aster" || btc.OpenInterestUsd != nil || !near(btcVolume, 573689735.45) {
		t.Fatalf("BTC = %+v, want aster rows, no OI (per-symbol only) and quoteVolume", btc)
	}
	if got["1000PEPEUSDT"].Symbol != "PEPE" || got["1000PEPEUSDT"].Book == nil {
		t.Fatalf("1000PEPE = %+v, want PEPE with a book", got["1000PEPEUSDT"])
	}
}

package venue

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestBackpackMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/api/v1/markets":      "backpack_markets.json",
		"/api/v1/markPrices":   "backpack_mark_prices.json",
		"/api/v1/tickers":      "backpack_tickers.json",
		"/api/v1/openInterest": "backpack_open_interest.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewBackpack(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{"NVDA.US_USDC_PERP", "MSFT.US_USDC_PERP", "BTC_USDC"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want open crypto perpetuals only", excluded)
		}
	}
	if len(got) != 3 {
		t.Fatalf("got %d markets, want BTC, ETH, kPEPE", len(got))
	}
	btc := got["BTC_USDC_PERP"]
	if !near(*btc.OpenInterestUsd, 370.79564/2*47815.9) ||
		!near(*btc.Volume24HUsd, 22403921.436722) {
		t.Fatalf("BTC = %+v, want one side of the OI x mark and the perp's own volume", btc)
	}
	next := time.UnixMilli(1796731200000).UTC()
	if btc.Funding.IntervalHours != 1 || !near(btc.Funding.Rate, -0.0000073584529258256) ||
		!btc.Funding.NextFundingAt.Equal(next) {
		t.Fatalf("BTC funding = %+v, want hourly due %v", *btc.Funding, next)
	}
	if eth := got["ETH_USDC_PERP"]; eth.Funding.IntervalHours != 8 {
		t.Fatalf("ETH funding = %+v, want 8-hourly from fundingInterval", *eth.Funding)
	}
	pepe := got["kPEPE_USDC_PERP"]
	if pepe.Symbol != "PEPE" || pepe.UnitsPerContract != 1000 ||
		!near(*pepe.OpenInterestUsd, 34775200/2*0.0036978) || !near(pepe.MarkUsd, 0.0036978/1000) {
		t.Fatalf("kPEPE = %+v, want PEPE x1000 priced per token", pepe)
	}
}

func TestBackpackTradeablePerp(t *testing.T) {
	t.Parallel()
	open := backpackMarket{MarketType: "PERP", OrderBookState: "Open", QuoteSymbol: "USDC"}
	cases := map[string]struct {
		edit func(*backpackMarket)
		want bool
	}{
		"post only":  {func(m *backpackMarket) { m.OrderBookState = "PostOnly" }, false},
		"closed":     {func(m *backpackMarket) { m.OrderBookState = "Closed" }, false},
		"spot":       {func(m *backpackMarket) { m.MarketType = "SPOT" }, false},
		"usdt quote": {func(m *backpackMarket) { m.QuoteSymbol = "USDT" }, false},
	}
	for name, c := range cases {
		m := open
		c.edit(&m)
		if got := m.tradeablePerp(); got != c.want {
			t.Errorf("%s: tradeablePerp = %v, want %v", name, got, c.want)
		}
	}
}

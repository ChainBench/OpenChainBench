package venue

import (
	"context"
	"net/http"
	"testing"
)

func TestBitgetMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/api/v2/mix/market/contracts":         "bitget_contracts.json",
		"/api/v2/mix/market/tickers":           "bitget_tickers.json",
		"/api/v2/mix/market/current-fund-rate": "bitget_current_fund_rate.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string {
		if r.URL.Query().Get("productType") != "USDT-FUTURES" {
			return ""
		}
		return files[r.URL.Path]
	})
	markets, err := NewBitget(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	if _, ok := got["AAPLUSDT"]; ok || len(got) != 4 {
		t.Fatalf("got %v, want BTC, ETH, 1000BONK, BIGTIME without the RWA stock", got)
	}
	btc := got["BTCUSDT"]
	if !near(*btc.OpenInterestUsd, 36568.7609000004485*47850) ||
		!near(*btc.Volume24HUsd, 2907146740.69107) || btc.Funding.IntervalHours != 8 {
		t.Fatalf("BTC = %+v, want holdingAmount x mark, usdtVolume, 8h", btc)
	}
	bonk := got["1000BONKUSDT"]
	if bonk.Symbol != "BONK" || bonk.UnitsPerContract != 1000 ||
		!near(bonk.MarkUsd, 0.001931/1000) || bonk.Funding.IntervalHours != 4 {
		t.Fatalf("1000BONK = %+v, want BONK x1000 on a 4h interval", bonk)
	}
	if got["BIGTIMEUSDT"].Funding.IntervalHours != 1 {
		t.Fatalf("BIGTIME funding = %+v, want hourly", *got["BIGTIMEUSDT"].Funding)
	}
}

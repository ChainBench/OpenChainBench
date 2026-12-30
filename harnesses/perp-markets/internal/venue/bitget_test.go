package venue

import (
	"context"
	"net/http"
	"testing"
	"time"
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
	for _, excluded := range []string{"AAPLUSDT", "MAGICUSDT", "ETHUSDT_260327"} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want crypto perpetuals in normal trading only", excluded)
		}
	}
	if len(got) != 4 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000BONK, BIGTIME", len(got))
	}
	btc := got["BTCUSDT"]
	if !near(*btc.OpenInterestUsd, 36568.7609000004485*47850) ||
		!near(*btc.Volume24HUsd, 2907146740.69107) || btc.Funding.IntervalHours != 8 {
		t.Fatalf("BTC = %+v, want holdingAmount x mark, usdtVolume, 8h", btc)
	}
	if !near(btc.Funding.Rate, 0.000017) ||
		!btc.Funding.NextFundingAt.Equal(time.UnixMilli(1796745600000)) {
		t.Fatalf("BTC funding = %+v, want fundingRate due at nextUpdate", *btc.Funding)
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

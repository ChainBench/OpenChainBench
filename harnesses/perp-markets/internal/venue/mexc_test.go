package venue

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestMEXCMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/api/v1/contract/detail":       "mexc_contract_detail.json",
		"/api/v1/contract/ticker":       "mexc_contract_ticker.json",
		"/api/v1/contract/funding_rate": "mexc_funding_rate.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewMEXC(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{
		"MUSTOCK_USDT", "DANGOTESTOCK_USDT", "NVIDIA_USDT", "PEPE_USDC", "PREDICT_USDT", "MX_USDT",
		"EUR_USDT", "XAU_USDT", "MAGIC_USDT", "OMG_USDT", "ETH_USDT_260327",
	} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want listed USDT crypto perpetuals only", excluded)
		}
	}
	if len(got) != 5 {
		t.Fatalf("got %d markets, want BTC, ETH, 1000BONK, BIGTIME, XAUT", len(got))
	}
	if got["XAUT_USDT"].Symbol != "XAUT" {
		t.Fatalf("XAUT = %+v, want the gold token kept next to the excluded XAU", got["XAUT_USDT"])
	}
	btc := got["BTC_USDT"]
	if !near(*btc.OpenInterestUsd, 906578393*0.0001*47850.7) ||
		!near(*btc.Volume24HUsd, 4027583661.75947) || btc.Funding.IntervalHours != 8 {
		t.Fatalf("BTC = %+v, want holdVol x contractSize x fair price, amount24, 8h", btc)
	}
	if !near(btc.Funding.Rate, 0.000016) ||
		!btc.Funding.NextFundingAt.Equal(time.UnixMilli(1796745600000)) {
		t.Fatalf("BTC funding = %+v, want fundingRate due at nextSettleTime", *btc.Funding)
	}
	bonk := got["1000BONK_USDT"]
	if bonk.Symbol != "BONK" || !near(*bonk.OpenInterestUsd, 99043*10000*0.00193) {
		t.Fatalf("1000BONK = %+v, want BONK with OI in USD", bonk)
	}
	if got["BIGTIME_USDT"].Funding.IntervalHours != 1 {
		t.Fatalf(
			"BIGTIME funding = %+v, want the hourly collectCycle",
			*got["BIGTIME_USDT"].Funding,
		)
	}
}

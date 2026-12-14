package venue

import (
	"context"
	"net/http"
	"testing"
	"time"
)

func TestKuCoinMarkets(t *testing.T) {
	t.Parallel()
	files := map[string]string{
		"/api/v1/contracts/active": "kucoin_contracts_active.json",
		"/api/v1/allTickers":       "kucoin_all_tickers.json",
	}
	srv := serveFixtures(t, func(r *http.Request) string { return files[r.URL.Path] })
	markets, err := NewKuCoin(srv.Client(), srv.URL).Markets(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := bySymbol(t, markets)
	for _, excluded := range []string{
		"XBTUSDM", "XBTMZ26", "SOLUSDCM", "AAPLUSDTM", "PREDICTUSDTM", "MAGICUSDTM",
	} {
		if _, ok := got[excluded]; ok {
			t.Errorf("%s published, want USDT crypto perpetuals in normal trading only", excluded)
		}
	}
	if len(got) != 5 {
		t.Fatalf("got %d markets, want XBT, ETH, DOGE, 1000BONK, BIGTIME", len(got))
	}
	btc := got["XBTUSDTM"]
	if btc.Symbol != "BTC" || !near(*btc.OpenInterestUsd, 12408231*0.001*47846.02) {
		t.Fatalf("XBTUSDTM = %+v, want BTC with lots x multiplier x mark", btc)
	}
	if !near(*btc.Volume24HUsd, 767348765.5974/2) {
		t.Fatalf("BTC volume = %v, want turnoverOf24h halved (it counts maker and taker)",
			*btc.Volume24HUsd)
	}
	if !near(btc.Funding.Rate, 0.000056) ||
		!btc.Funding.NextFundingAt.Equal(time.UnixMilli(1796745600000)) {
		t.Fatalf("BTC funding = %+v, want fundingFeeRate due at nextFundingRateDateTime",
			*btc.Funding)
	}
	if got["ETHUSDTM"].Funding.IntervalHours != 4 {
		t.Fatalf("ETH funding = %+v, want the current 4h granularity over the configured 8h",
			*got["ETHUSDTM"].Funding)
	}
	if got["DOGEUSDTM"].Funding.IntervalHours != 8 ||
		got["BIGTIMEUSDTM"].Funding.IntervalHours != 1 {
		t.Fatalf("intervals DOGE=%v BIGTIME=%v, want 8h from the configured granularity and 1h",
			got["DOGEUSDTM"].Funding.IntervalHours, got["BIGTIMEUSDTM"].Funding.IntervalHours)
	}
	bonk := got["1000BONKUSDTM"]
	if bonk.Symbol != "BONK" || bonk.UnitsPerContract != 1000 || bonk.Book == nil ||
		!near(bonk.MarkUsd, 0.001929/1000) || bonk.Funding.IntervalHours != 4 {
		t.Fatalf("1000BONK = %+v, want BONK x1000 with a book on a 4h interval", bonk)
	}
}

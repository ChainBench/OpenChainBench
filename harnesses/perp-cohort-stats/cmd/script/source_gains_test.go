package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"
)

func TestGainsVolume24hFromDays_Blend(t *testing.T) {
	// 2026-09-14 on the Gains backend: auto+direct = 151.9M for the full
	// day, 09-13 = 37.4M (the figure bench 266 stores for that day).
	yesterday, today := 37.35e6, 151.9e6

	// At 18:00 UTC: today + 6/24 of yesterday.
	now := time.Date(2026, 9, 14, 18, 0, 0, 0, time.UTC)
	got := gainsVolume24hFromDays(today, yesterday, true, now)
	want := today + yesterday*6/24
	if math.Abs(got-want) > 1 {
		t.Fatalf("got %.0f want %.0f", got, want)
	}

	// Just after midnight: yesterday's full day dominates.
	now = time.Date(2026, 9, 15, 0, 0, 0, 0, time.UTC)
	if got := gainsVolume24hFromDays(0, today, true, now); math.Abs(got-today) > 1 {
		t.Fatalf("midnight: got %.0f want %.0f", got, today)
	}
}

func TestGainsVolume24hFromDays_YesterdayMissing(t *testing.T) {
	early := time.Date(2026, 9, 14, 6, 0, 0, 0, time.UTC)
	if v := gainsVolume24hFromDays(10e6, 0, false, early); v != 0 {
		t.Fatalf("a quarter day must not be published as 24h: %v", v)
	}
	late := time.Date(2026, 9, 14, 22, 0, 0, 0, time.UTC)
	if v := gainsVolume24hFromDays(10e6, 0, false, late); v != 10e6 {
		t.Fatalf("late in the day today alone is close enough: %v", v)
	}
}

func TestGainsVolume24hFromDays_Degenerate(t *testing.T) {
	now := time.Date(2026, 9, 14, 12, 0, 0, 0, time.UTC)
	if v := gainsVolume24hFromDays(0, 0, true, now); v != 0 {
		t.Fatalf("no volume: %v", v)
	}
	if v := gainsVolume24hFromDays(-5, -5, true, now); v != 0 {
		t.Fatalf("negative: %v", v)
	}
}

func TestGainsMarkets_DelistedAndClasses(t *testing.T) {
	var tv gainsTradingVariables
	body := `{
	  "groups": [{"name":"crypto"},{"name":"forex"},{"name":"stocks-2"},{"name":"indices"},{"name":"commodities-1"},{"name":"altcoins"},{"name":"forex-exotic"}],
	  "pairs": [
	    {"from":"BTC","to":"USD","groupIndex":"0"},
	    {"from":"EUR","to":"USD","groupIndex":"1"},
	    {"from":"USD","to":"JPY","groupIndex":"1"},
	    {"from":"AAPL","to":"USD","groupIndex":"2"},
	    {"from":"SPY","to":"USD","groupIndex":"3"},
	    {"from":"XAU","to":"USD","groupIndex":"4"},
	    {"from":"MATIC","to":"USD","groupIndex":"5"},
	    {"from":"USD","to":"ZAR","groupIndex":"6"}
	  ],
	  "pairInfos": {"maxLeverages": [0, 0, 0, 5000, 0, 0, 1, 1]}
	}`
	if err := json.Unmarshal([]byte(body), &tv); err != nil {
		t.Fatal(err)
	}
	markets, unknown := gainsMarkets(tv)
	if len(unknown) != 0 {
		t.Fatalf("unknown groups: %v", unknown)
	}
	if len(markets) != 6 {
		t.Fatalf("a max leverage of 1 (0.001x) is a delisted pair: got %d markets, want 6", len(markets))
	}
	got := map[string]string{}
	for _, m := range markets {
		got[m.base] = m.class
	}
	want := map[string]string{"BTC": classCrypto, "EUR": classForex, "JPY": classForex, "AAPL": classStocks, "SPY": classIndices, "XAU": classCommodities}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s: got %q want %q (all: %v)", k, got[k], v, got)
		}
	}
}

func TestGainsMarkets_LadderGroupsAreCrypto(t *testing.T) {
	var tv gainsTradingVariables
	body := `{"groups":[{"name":"crypto-degen-ladder"},{"name":"crypto-top-ladder"},{"name":"indices"}],
	  "pairs":[{"from":"BTCDEGEN","to":"USD","groupIndex":"0"},{"from":"BTC1000","to":"USD","groupIndex":"1"},{"from":"SPY","to":"USD","groupIndex":"2"}],
	  "pairInfos":{"maxLeverages":[0,0,0]}}`
	if err := json.Unmarshal([]byte(body), &tv); err != nil {
		t.Fatal(err)
	}
	markets, unknown := gainsMarkets(tv)
	if len(unknown) != 0 {
		t.Fatalf("unknown groups: %v", unknown)
	}
	want := []gainsMarket{{"BTCDEGEN", classCrypto}, {"BTC1000", classCrypto}, {"SPY", classIndices}}
	if !slices.Equal(markets, want) {
		t.Fatalf("got %v want %v", markets, want)
	}
}

func TestGainsNativeSource_MarketsSplit(t *testing.T) {
	tests := []struct {
		name       string
		lastGroup  string
		wantActive float64
		wantSplit  map[string]int
	}{
		{"known groups publish the split", "crypto-top-ladder", 3,
			map[string]int{classCrypto: 2, classIndices: 1}},
		{"an unknown group withholds the split", "prediction", 3, nil},
		{"an unknown crypto group withholds the split", "crypto-new", 3, nil},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			body := fmt.Sprintf(`{"groups":[{"name":"crypto"},{"name":"indices"},{"name":%q}],
			  "pairs":[{"from":"BTC","to":"USD","groupIndex":"0"},{"from":"SPY","to":"USD","groupIndex":"1"},
			    {"from":"BTC1000","to":"USD","groupIndex":"2"},{"from":"","to":"","groupIndex":"0"}],
			  "pairInfos":{"maxLeverages":[0,0,0]}}`, tc.lastGroup)
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write([]byte(body))
			}))
			defer srv.Close()
			s := &GainsNativeSource{client: srv.Client(), tvURL: srv.URL, venue: "gains", name: srcGainsNative}
			res := newSourceResult()

			s.markets(res, "gains")

			if got := res.Values["gains"][mActiveMarkets]; got != tc.wantActive {
				t.Errorf("active markets = %v, want %v", got, tc.wantActive)
			}
			if got := res.Breadth["gains"]; !maps.Equal(got, tc.wantSplit) {
				t.Errorf("split = %v, want %v", got, tc.wantSplit)
			}
		})
	}
}

func TestGainsMarkets_UnknownGroupWithholdsNothingSilently(t *testing.T) {
	var tv gainsTradingVariables
	body := `{"groups":[{"name":"crypto"},{"name":"prediction"}],
	  "pairs":[{"from":"BTC","to":"USD","groupIndex":"0"},{"from":"X","to":"USD","groupIndex":"1"}],
	  "pairInfos":{"maxLeverages":[0,0]}}`
	if err := json.Unmarshal([]byte(body), &tv); err != nil {
		t.Fatal(err)
	}
	markets, unknown := gainsMarkets(tv)
	if len(markets) != 1 || len(unknown) != 1 || unknown[0] != "prediction" {
		t.Fatalf("markets=%v unknown=%v", markets, unknown)
	}
}

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type ironflowAccountRow struct {
	address string
	ageMin  int
}

func TestHyperliquid_IronflowLeverage(t *testing.T) {
	now := time.UnixMilli(1700003600000)
	many := make([]ironflowAccountRow, 25)
	for i := range many {
		many[i] = ironflowAccountRow{address: fmt.Sprintf("0x%040d", i), ageMin: 1}
	}
	cases := []struct {
		name      string
		rows      []ironflowAccountRow
		infoFails bool
		wantReads int
		wantLev   []float64
	}{
		{
			name:      "one read per account",
			rows:      []ironflowAccountRow{{"0xa", 2}, {"0xa", 3}, {"0xb", 4}},
			wantReads: 2,
			wantLev:   []float64{25, 25, 25},
		},
		{
			name:      "past the read window",
			rows:      []ironflowAccountRow{{"0xa", 31}},
			wantReads: 0,
			wantLev:   []float64{0},
		},
		{
			name:      "reads capped per tick",
			rows:      many,
			wantReads: hlLeverageReadsPerTick,
			wantLev: append(repeat(25, hlLeverageReadsPerTick),
				repeat(0, len(many)-hlLeverageReadsPerTick)...),
		},
		{
			name:      "failed read keeps the events",
			rows:      []ironflowAccountRow{{"0xa", 1}, {"0xb", 1}},
			infoFails: true,
			wantReads: 1,
			wantLev:   []float64{0, 0},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var mu sync.Mutex
			reads := 0
			handler := func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/v1/liquidations" {
					parts := make([]string, len(tc.rows))
					for i, row := range tc.rows {
						ts := now.Add(-time.Duration(row.ageMin) * time.Minute).UnixMilli()
						parts[i] = fmt.Sprintf(`{"market":"ETH-PERP","address":%q,`+
							`"timestamp":%d,"block_number":%d,"sequence":1,`+
							`"price":"2000","size":"1"}`, row.address, ts, i)
					}
					_, _ = fmt.Fprintf(w, `{"data":[%s],"pagination":{"has_more":false}}`,
						strings.Join(parts, ","))
					return
				}
				var body map[string]string
				_ = json.NewDecoder(r.Body).Decode(&body)
				mu.Lock()
				reads++
				mu.Unlock()
				if tc.infoFails || body["type"] != "activeAssetData" || body["coin"] != "ETH" {
					http.Error(w, "bad request", http.StatusBadRequest)
					return
				}
				_, _ = fmt.Fprint(w, `{"leverage":{"type":"cross","value":25}}`)
			}
			srv := httptest.NewServer(http.HandlerFunc(handler))
			defer srv.Close()

			h := &Hyperliquid{
				infoURL:         srv.URL,
				ironflowBaseURL: srv.URL,
				ironflowAPIKey:  "k",
				now:             func() time.Time { return now },
			}
			events, err := h.FetchLiquidationsSince("ETH", now.Add(-time.Hour).UnixMilli())
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if reads != tc.wantReads {
				t.Errorf("leverage reads = %d, want %d", reads, tc.wantReads)
			}
			got := make([]float64, len(events))
			for i, e := range events {
				got[i] = e.Leverage
			}
			if fmt.Sprint(got) != fmt.Sprint(tc.wantLev) {
				t.Errorf("leverage = %v, want %v", got, tc.wantLev)
			}
		})
	}
}

func repeat(v float64, n int) []float64 {
	out := make([]float64, n)
	for i := range out {
		out[i] = v
	}
	return out
}

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

type leverageRow struct {
	address string
	ageMin  int
	block   int64
}

type leverageFeed struct {
	mu       sync.Mutex
	now      time.Time
	rows     []leverageRow
	leverage map[string]float64
	status   int
	answer   string
	reads    []string
}

func (f *leverageFeed) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.URL.Path == "/v1/liquidations" {
		parts := make([]string, len(f.rows))
		for i, row := range f.rows {
			ts := f.now.Add(-time.Duration(row.ageMin) * time.Minute).UnixMilli()
			parts[i] = ironflowRow(r.URL.Query().Get("market"), row.address, ts, row.block, 1,
				"2000", "1")
		}
		_, _ = fmt.Fprintf(w, `{"data":[%s],"pagination":{"has_more":false}}`,
			strings.Join(parts, ","))
		return
	}
	var body map[string]string
	_ = json.NewDecoder(r.Body).Decode(&body)
	f.reads = append(f.reads, body["user"]+"/"+body["coin"])
	switch {
	case body["type"] != "activeAssetData":
		http.Error(w, "bad request", http.StatusBadRequest)
	case f.status != 0:
		http.Error(w, "busy", f.status)
	case f.answer != "":
		_, _ = fmt.Fprint(w, f.answer)
	default:
		lev, ok := f.leverage[body["user"]]
		if !ok {
			lev = 25
		}
		_, _ = fmt.Fprintf(w, `{"leverage":{"type":"cross","value":%g}}`, lev)
	}
}

func (f *leverageFeed) fetch(t *testing.T, h *Hyperliquid, asset string) []LiqEvent {
	t.Helper()
	f.mu.Lock()
	since := f.now.Add(-time.Hour).UnixMilli()
	f.reads = nil
	f.mu.Unlock()
	events, err := h.FetchLiquidationsSince(asset, since)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	return events
}

func newLeverageSource(t *testing.T, f *leverageFeed) *Hyperliquid {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(srv.Close)
	h := NewHyperliquid()
	h.infoURL, h.ironflowBaseURL, h.ironflowAPIKey = srv.URL, srv.URL, "k"
	h.now = func() time.Time {
		f.mu.Lock()
		defer f.mu.Unlock()
		return f.now
	}
	return h
}

func hlAddr(i int) string { return fmt.Sprintf("0x%040x", i) }

func ethReads(ids ...int) []string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = hlAddr(id) + "/ETH"
	}
	return out
}

func leverages(events []LiqEvent) []float64 {
	out := make([]float64, len(events))
	for i, e := range events {
		out[i] = e.Leverage
	}
	return out
}

func freshRows(n int) []leverageRow {
	rows := make([]leverageRow, n)
	for i := range rows {
		rows[i] = leverageRow{address: hlAddr(i + 1), ageMin: 1, block: int64(i + 1)}
	}
	return rows
}

func TestHyperliquid_IronflowLeverage(t *testing.T) {
	upper := "0xABCDEF" + strings.Repeat("0", 34)
	lower := strings.ToLower(upper)
	capIDs := make([]int, hlLeverageReadsPerTick)
	capLev := make([]float64, hlLeverageReadsPerTick+3)
	for i := range capIDs {
		capIDs[i], capLev[i] = i+1, 25
	}
	capLev[1] = 40
	cases := []struct {
		name      string
		rows      []leverageRow
		status    int
		answer    string
		wantReads []string
		wantLev   []float64
	}{
		{
			name: "one read per normalized address",
			rows: []leverageRow{
				{upper, 2, 1}, {upper, 3, 2}, {"", 3, 3}, {hlAddr(2), 4, 4},
			},
			wantReads: append([]string{lower + "/ETH"}, ethReads(2)...),
			wantLev:   []float64{25, 25, 0, 40},
		},
		{
			name: "malformed address is not read",
			rows: []leverageRow{
				{"0x" + strings.Repeat("z", 40), 1, 1}, {"0x1234", 1, 2}, {hlAddr(2), 1, 3},
			},
			wantReads: ethReads(2),
			wantLev:   []float64{0, 0, 40},
		},
		{
			name:      "past the read window",
			rows:      []leverageRow{{hlAddr(1), 29, 1}, {hlAddr(2), 31, 2}},
			wantReads: ethReads(1),
			wantLev:   []float64{25, 0},
		},
		{
			name:      "reads capped per tick",
			rows:      freshRows(hlLeverageReadsPerTick + 3),
			wantReads: ethReads(capIDs...),
			wantLev:   capLev,
		},
		{
			name:      "failed read keeps the events",
			rows:      freshRows(2),
			status:    http.StatusTooManyRequests,
			wantReads: ethReads(1),
			wantLev:   []float64{0, 0},
		},
		{
			name:      "answer without leverage",
			rows:      freshRows(2),
			answer:    `{}`,
			wantReads: ethReads(1),
			wantLev:   []float64{0, 0},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			now := time.UnixMilli(1700003600000)
			f := &leverageFeed{now: now, rows: tc.rows, status: tc.status,
				answer: tc.answer, leverage: map[string]float64{hlAddr(2): 40}}
			h := newLeverageSource(t, f)
			events := f.fetch(t, h, "ETH")
			if !slices.Equal(f.reads, tc.wantReads) {
				t.Errorf("leverage reads = %v, want %v", f.reads, tc.wantReads)
			}
			if got := leverages(events); !slices.Equal(got, tc.wantLev) {
				t.Errorf("leverage = %v, want %v", got, tc.wantLev)
			}
		})
	}
}

func TestHyperliquid_LeverageAcrossTicks(t *testing.T) {
	now := time.UnixMilli(1700003600000)
	f := &leverageFeed{now: now, rows: freshRows(12)}
	h := newLeverageSource(t, f)
	f.fetch(t, h, "ETH")

	f.mu.Lock()
	f.now = now.Add(5 * time.Minute)
	for i := range f.rows {
		f.rows[i].ageMin += 5
	}
	newer := []leverageRow{{hlAddr(13), 1, 13}, {hlAddr(14), 2, 14}}
	f.rows = append(newer, f.rows...)
	f.mu.Unlock()
	events := f.fetch(t, h, "ETH")

	wantReads := ethReads(13, 14)
	if !slices.Equal(f.reads, wantReads) {
		t.Errorf("second tick reads = %v, want only the new accounts %v", f.reads, wantReads)
	}
	if got := leverages(events)[:2]; !slices.Equal(got, []float64{25, 25}) {
		t.Errorf("new events leverage = %v, want [25 25]", got)
	}

	f.fetch(t, h, "BTC")
	if len(f.reads) != hlLeverageReadsPerTick || f.reads[0] != hlAddr(13)+"/BTC" {
		t.Errorf("BTC reads = %v, want %d reads keyed by coin", f.reads, hlLeverageReadsPerTick)
	}
}

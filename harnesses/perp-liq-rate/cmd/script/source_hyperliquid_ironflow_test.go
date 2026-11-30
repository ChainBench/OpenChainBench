package main

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func ironflowRow(market, address string, ts, block, seq int64, price, size string) string {
	const row = `{"source":"hyperliquid","market":%q,"address":%q,"timestamp":%d,` +
		`"block_number":%d,"sequence":%d,"price":%q,"size":%q,"side":"sell"}`
	return fmt.Sprintf(row, market, address, ts, block, seq, price, size)
}

func TestHyperliquid_Ironflow_PagesNewestFirst(t *testing.T) {
	var auth []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if r.URL.Path != "/v1/liquidations" ||
			q.Get("market") != "ETH-PERP" ||
			q.Get("order") != "desc" ||
			q.Get("limit") != "1000" ||
			q.Get("from") != "1700000000000" {
			http.Error(w, "unexpected request "+r.URL.String(), http.StatusBadRequest)
			return
		}
		auth = append(auth, r.Header.Get("Authorization"))
		if q.Get("cursor") == "" {
			const first = `{"data":[%s,%s],"pagination":{"next_cursor":"p2","has_more":true}}`
			_, _ = fmt.Fprintf(w, first,
				ironflowRow("ETH-PERP", "", 1700000300000, 20, 7, "2000", "1.5"),
				ironflowRow("xyz:ETH", "", 1700000250000, 19, 1, "2000", "100"))
			return
		}
		_, _ = fmt.Fprintf(w, `{"data":[%s],"pagination":{"next_cursor":null,"has_more":false}}`,
			ironflowRow("ETH-PERP", "", 1700000100000, 10, 3, "1900", "0.5"))
	}))
	defer srv.Close()

	h := &Hyperliquid{
		infoURL:         srv.URL,
		ironflowBaseURL: srv.URL,
		ironflowAPIKey:  "k",
		archiveAPIKey:   "oxa",
	}
	events, err := h.FetchLiquidationsSince("ETH", 1700000000000)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := []LiqEvent{
		{Key: "ifl:ETH-PERP:20:7", NotionalUSD: 3000, TimestampMs: 1700000300000},
		{Key: "ifl:ETH-PERP:10:3", NotionalUSD: 950, TimestampMs: 1700000100000},
	}
	if len(events) != len(want) {
		t.Fatalf("got %d events, want %d: %+v", len(events), len(want), events)
	}
	for i := range want {
		if events[i] != want[i] {
			t.Errorf("event[%d] = %+v, want %+v", i, events[i], want[i])
		}
	}
	if len(auth) != 2 || auth[0] != "Bearer k" || auth[1] != "Bearer k" {
		t.Errorf("Authorization headers = %q, want Bearer k on both pages", auth)
	}
}

func TestHyperliquid_Ironflow_PageCapHandsOverReadRows(t *testing.T) {
	page := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		page++
		ts := int64(1700010000000 - page*1000)
		_, _ = fmt.Fprintf(w, `{"data":[%s],"pagination":{"next_cursor":"more","has_more":true}}`,
			ironflowRow("BTC-PERP", "", ts, int64(page), 0, "60000", "0.1"))
	}))
	defer srv.Close()

	h := &Hyperliquid{infoURL: srv.URL, ironflowBaseURL: srv.URL, ironflowAPIKey: "k"}
	events, err := h.FetchLiquidationsSince("BTC", 1700000000000)

	var partial *partialWindowError
	if !errors.As(err, &partial) {
		t.Fatalf("err = %v, want a partialWindowError", err)
	}
	if len(events) != ironflowMaxPages {
		t.Errorf("got %d events, want the %d rows read", len(events), ironflowMaxPages)
	}
	if want := int64(1700010000000 - ironflowMaxPages*1000); partial.OldestReadMs != want {
		t.Errorf("OldestReadMs = %d, want %d", partial.OldestReadMs, want)
	}
}

func TestHyperliquid_Ironflow_SkippedRowOutsideTheRead(t *testing.T) {
	cases := []struct {
		name string
		ts   int64
	}{
		{"no timestamp", 0},
		{"timestamp in microseconds", 1700000100000 * 1000},
		{"timestamp before the request", 1600000000000},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			row := ironflowRow("SOL-PERP", "", tc.ts, 5, 1, "n/a", "10")
			page := `{"data":[` + row + `],"pagination":{"next_cursor":null,"has_more":false}}`
			body := func(w http.ResponseWriter, _ *http.Request) { _, _ = fmt.Fprint(w, page) }
			srv := httptest.NewServer(http.HandlerFunc(body))
			defer srv.Close()

			h := &Hyperliquid{infoURL: srv.URL, ironflowBaseURL: srv.URL, ironflowAPIKey: "k"}
			before := time.Now().UnixMilli()
			_, err := h.FetchLiquidationsSince("SOL", 1700000000000)

			var partial *partialWindowError
			if !errors.As(err, &partial) {
				t.Fatalf("err = %v, want a partial read", err)
			}
			if got := partial.SkippedRowMs; got < before || got > time.Now().UnixMilli() {
				t.Errorf("skipped row edge = %d, want the time of the read", got)
			}
		})
	}
}

func TestHyperliquid_Ironflow_PageEnds(t *testing.T) {
	const rowMs = 1700000100000
	good := ironflowRow("SOL-PERP", "", rowMs, 5, 1, "80", "10")
	bad := ironflowRow("SOL-PERP", "", rowMs, 5, 2, "n/a", "10")
	badLater := ironflowRow("SOL-PERP", "", rowMs+60000, 6, 1, "n/a", "10")
	const last = `],"pagination":{"next_cursor":null,"has_more":false}}`
	cases := []struct {
		name          string
		body          string
		wantEvents    int
		wantOldestMs  int64
		wantSkippedMs int64
		wantErr       bool
	}{
		{"last page with a cursor", `{"data":[` + good +
			`],"pagination":{"next_cursor":"x","has_more":false}}`, 1, 0, 0, false},
		{"more rows but no cursor", `{"data":[` + good +
			`],"pagination":{"next_cursor":null,"has_more":true}}`, 1, rowMs, 0, true},
		{"empty page", `{"data":[` + last, 0, 0, 0, false},
		{"unreadable price skips the row", `{"data":[` + good + `,` + bad + last,
			1, 0, rowMs, true},
		{"two unreadable rows keep the newer",
			`{"data":[` + good + `,` + bad + `,` + badLater + last, 1, 0, rowMs + 60000, true},
		{"one unreadable row alone", `{"data":[` + bad + last, 0, 0, rowMs, true},
		{"capped read with a later unreadable row", `{"data":[` + good + `,` + badLater +
			`],"pagination":{"next_cursor":null,"has_more":true}}`, 1, rowMs, rowMs + 60000, true},
		{"every row unreadable", `{"data":[` + badLater + `,` + bad + last,
			0, 0, rowMs + 60000, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := func(w http.ResponseWriter, _ *http.Request) { _, _ = fmt.Fprint(w, tc.body) }
			srv := httptest.NewServer(http.HandlerFunc(body))
			defer srv.Close()

			h := &Hyperliquid{infoURL: srv.URL, ironflowBaseURL: srv.URL, ironflowAPIKey: "k"}
			events, err := h.FetchLiquidationsSince("SOL", 1700000000000)

			var partial *partialWindowError
			var got partialWindowError
			if errors.As(err, &partial) {
				got = *partial
			}
			if got.OldestReadMs != tc.wantOldestMs || got.SkippedRowMs != tc.wantSkippedMs {
				t.Errorf("oldest read %d, skipped row %d; want %d, %d (err %v)", got.OldestReadMs,
					got.SkippedRowMs, tc.wantOldestMs, tc.wantSkippedMs, err)
			}
			if (err != nil) != tc.wantErr {
				t.Errorf("err = %v, want error %v", err, tc.wantErr)
			}
			if len(events) != tc.wantEvents {
				t.Errorf("got %d events, want %d", len(events), tc.wantEvents)
			}
		})
	}
}

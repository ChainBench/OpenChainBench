package main

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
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

func TestHyperliquid_Ironflow_PageEnds(t *testing.T) {
	good := ironflowRow("SOL-PERP", "", 1700000100000, 5, 1, "80", "10")
	bad := ironflowRow("SOL-PERP", "", 1700000100000, 5, 1, "n/a", "10")
	cases := []struct {
		name        string
		body        string
		wantEvents  int
		wantPartial bool
		wantErr     bool
	}{
		{"last page with a cursor", `{"data":[` + good +
			`],"pagination":{"next_cursor":"x","has_more":false}}`, 1, false, false},
		{"more rows but no cursor", `{"data":[` + good +
			`],"pagination":{"next_cursor":null,"has_more":true}}`, 1, true, true},
		{"unreadable price", `{"data":[` + bad +
			`],"pagination":{"next_cursor":null,"has_more":false}}`, 0, false, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := func(w http.ResponseWriter, _ *http.Request) { _, _ = fmt.Fprint(w, tc.body) }
			srv := httptest.NewServer(http.HandlerFunc(body))
			defer srv.Close()

			h := &Hyperliquid{infoURL: srv.URL, ironflowBaseURL: srv.URL, ironflowAPIKey: "k"}
			events, err := h.FetchLiquidationsSince("SOL", 1700000000000)

			var partial *partialWindowError
			if got := errors.As(err, &partial); got != tc.wantPartial {
				t.Errorf("partial window = %v, want %v (err %v)", got, tc.wantPartial, err)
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

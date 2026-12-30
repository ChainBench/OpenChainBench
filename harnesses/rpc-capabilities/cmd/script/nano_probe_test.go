package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The ok body is what app.natrium.io/api answered to block_count on
// 2026-12-29; rate-limited public proxies append request counters.
func TestCallNanoBlockCount(t *testing.T) {
	cases := []struct {
		name       string
		status     int
		body       string
		wantHeight uint64
		wantResult string
	}{
		{"ok", 200, `{"cemented":"227701507","count":"227701837","unchecked":"446"}`, 227701507, "ok"},
		{"ok with proxy counters", 200, `{"count":"227701510","unchecked":"422","cemented":"227701501","requestsLimit":"5000","requestsRemaining":"4999"}`, 227701501, "ok"},
		{"node error", 200, `{"error":"Action not allowed"}`, 0, "jsonrpc_err"},
		{"missing cemented", 200, `{"count":"227701510"}`, 0, "jsonrpc_err"},
		{"bad json", 200, `not json`, 0, "http_err"},
		{"bad gateway", 502, `error code: 502`, 0, "http_err"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var req struct {
					Action string `json:"action"`
				}
				if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
					t.Errorf("request body: %v", err)
				}
				if r.Method != http.MethodPost || req.Action != "block_count" {
					t.Errorf("got %s action %q, want POST block_count", r.Method, req.Action)
				}
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			height, result, _, _ := callNanoBlockCount(context.Background(), srv.URL)
			if height != tc.wantHeight || result != tc.wantResult {
				t.Fatalf("got (%d, %q), want (%d, %q)", height, result, tc.wantHeight, tc.wantResult)
			}
		})
	}
}

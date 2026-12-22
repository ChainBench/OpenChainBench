package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The response shape below is what api.zecblock.com/v1/network/info returned
// on 2026-12-21, trimmed to the fields around the one the probe reads.
func TestCallZecBlockHeight(t *testing.T) {
	cases := []struct {
		name       string
		status     int
		body       string
		wantHeight uint64
		wantResult string
	}{
		{"ok", 200, `{"data":{"blocks":3699479,"height":3699479},"meta":{"network":"mainnet","indexedHeight":3699479}}`, 3699479, "ok"},
		{"zero height", 200, `{"data":{"blocks":0,"height":0}}`, 0, "jsonrpc_err"},
		{"bad json", 200, `not json`, 0, "http_err"},
		{"rate limited", 429, `{"title":"Too Many Requests"}`, 0, "http_err"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer srv.Close()

			height, result, _, _ := callZecBlockHeight(context.Background(), srv.URL)
			if height != tc.wantHeight || result != tc.wantResult {
				t.Fatalf("got (%d, %q), want (%d, %q)", height, result, tc.wantHeight, tc.wantResult)
			}
		})
	}
}

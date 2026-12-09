package app

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/collect"
	"github.com/mobula/perp-markets/internal/snapshot"
)

var update = flag.Bool("update", false, "rewrite the golden snapshot")

const goldenPath = "../../testdata/snapshot.golden.json"

var venueFixtures = map[string]string{
	"/info":                      "hyperliquid_meta_and_asset_ctxs.json",
	"/fapi/v1/exchangeInfo":      "binance_exchange_info.json",
	"/fapi/v1/premiumIndex":      "binance_premium_index.json",
	"/fapi/v1/fundingInfo":       "binance_funding_info.json",
	"/fapi/v1/ticker/24hr":       "binance_ticker_24hr.json",
	"/fapi/v1/ticker/bookTicker": "binance_book_ticker.json",
	"/v5/market/tickers":         "bybit_tickers.json",
	"/markets":                   "gmx_markets.json",
	"/markets/tickers":           "gmx_tickers.json",
	"/pairs":                     "gmx_pairs.json",
}

func fakeVenues(t *testing.T, down string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down != "" && strings.HasPrefix(r.URL.Path, down) {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		name := venueFixtures[r.URL.Path]
		if r.URL.Path == "/v5/market/instruments-info" {
			name = "bybit_instruments_page1.json"
			if r.URL.Query().Get("cursor") == "page2" {
				name = "bybit_instruments_page2.json"
			}
		}
		body, err := os.ReadFile(filepath.Join("..", "venue", "testdata", name))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func fixtureUpstream(url string) Upstream {
	return func(venue, _ string) string {
		if fixtureVenues[venue] {
			return url
		}
		return url + "/unserved/" + venue
	}
}

var fixtureVenues = map[string]bool{
	"hyperliquid": true,
	"binance":     true,
	"bybit":       true,
	"gmx":         true,
}

func newTestApp(t *testing.T, upstream string) (*App, string) {
	t.Helper()
	file := filepath.Join(t.TempDir(), "snapshot.json")
	at := time.Date(2026, 12, 8, 11, 5, 0, 0, time.UTC)
	cfg := Config{
		SnapshotFile: file,
		Policy: collect.Policy{
			FetchTimeout: 5 * time.Second,
			StaleAfter:   3 * time.Minute,
			DropAfter:    10 * time.Minute,
		},
		Upstream: fixtureUpstream(upstream),
		Now:      func() time.Time { return at },
	}
	return New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil))), file
}

func get(t *testing.T, h http.Handler, path string) string {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s: %d", path, rec.Code)
	}
	return rec.Body.String()
}

func TestRefreshPublishesEveryVenue(t *testing.T) {
	t.Parallel()
	a, file := newTestApp(t, fakeVenues(t, "").URL)

	if err := a.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}

	written, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if served := get(t, a.handler, "/v1/snapshot"); served != string(written) {
		t.Fatal("/v1/snapshot differs from the published file")
	}
	var indented bytes.Buffer
	if err := json.Indent(&indented, written, "", "  "); err != nil {
		t.Fatal(err)
	}
	indented.WriteByte('\n')
	if *update {
		if err := os.WriteFile(goldenPath, indented.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	golden, err := os.ReadFile(goldenPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(golden, indented.Bytes()) {
		t.Fatalf("snapshot differs from %s; rerun with -update and review the diff", goldenPath)
	}
	metrics := get(t, a.handler, "/metrics")
	for _, want := range []string{
		`perp_markets_venue_markets{venue="hyperliquid"} 3`,
		`perp_markets_venue_markets{venue="binance"} 4`,
		`perp_markets_venue_markets{venue="bybit"} 4`,
		`perp_markets_venue_markets{venue="gmx"} 4`,
		`perp_markets_venue_filtered_markets{venue="gmx"} 0`,
	} {
		if !strings.Contains(metrics, want) {
			t.Errorf("/metrics lacks %s", want)
		}
	}
	if strings.Contains(metrics, `perp_markets_venue_filtered_markets{venue="bybit"}`) {
		t.Error("/metrics filters bybit, want a reference venue published whole")
	}
}

func TestVenueDownKeepsTheOthers(t *testing.T) {
	t.Parallel()
	a, file := newTestApp(t, fakeVenues(t, "/fapi/").URL)

	if err := a.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}

	written, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var snap snapshot.Snapshot
	if err := json.Unmarshal(written, &snap); err != nil {
		t.Fatal(err)
	}
	perVenue := map[string]int{}
	for _, m := range snap.Markets {
		perVenue[m.Venue]++
	}
	if perVenue["binance"] != 0 || perVenue["bybit"] != 4 || perVenue["hyperliquid"] != 3 {
		t.Fatalf("markets per venue = %v, want binance absent and the others whole", perVenue)
	}
	for _, v := range snap.Venues {
		if v.Venue != "binance" {
			continue
		}
		if !v.Stale || v.LastError == nil || *v.LastError != snapshot.FetchErrorCodeUpstreamStatus {
			t.Fatalf("binance = %+v, want stale with upstream_status", v)
		}
	}
	want := `perp_markets_fetch_errors_total{code="upstream_status",venue="binance"} 1`
	if !strings.Contains(get(t, a.handler, "/metrics"), want) {
		t.Fatalf("/metrics lacks %s", want)
	}
}

func TestRefresh_Interrupted(t *testing.T) {
	t.Parallel()
	a, file := newTestApp(t, fakeVenues(t, "").URL)
	previous := []byte(`{"version":1}`)
	if err := os.WriteFile(file, previous, 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if err := a.Refresh(ctx); err != nil {
		t.Fatal(err)
	}

	written, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(written, previous) {
		t.Fatalf("snapshot file = %s, want the previous file kept", written)
	}
}

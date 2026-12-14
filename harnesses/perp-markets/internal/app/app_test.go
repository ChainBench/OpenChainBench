package app

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/mobula/perp-markets/internal/collect"
	"github.com/mobula/perp-markets/internal/snapshot"
	"github.com/mobula/perp-markets/internal/venue/venuetest"
)

var update = flag.Bool("update", false, "rewrite the golden snapshot")

const goldenPath = "../../testdata/snapshot.golden.json"

func fakeVenues(t *testing.T, down string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down != "" && strings.HasPrefix(r.URL.Path, down) {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		name := venuetest.Fixture(r)
		if name == "" {
			http.NotFound(w, r)
			return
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
	"hyperliquid": true, "binance": true, "bybit": true, "lighter": true,
}

var referenceVenues = map[string]bool{
	"hyperliquid": true, "binance": true, "bybit": true, "extended": true, "backpack": true,
	"okx": true, "bitget": true, "gate": true, "kucoin": true,
}

var discardLogger = slog.New(slog.NewTextHandler(io.Discard, nil))

var testNow = time.Date(2026, 12, 8, 11, 5, 0, 0, time.UTC)

func testConfig(t *testing.T, upstream string) Config {
	t.Helper()
	return Config{
		SnapshotFile: filepath.Join(t.TempDir(), "snapshot.json"),
		Policy: collect.Policy{
			FetchTimeout: 5 * time.Second,
			StaleAfter:   3 * time.Minute,
			DropAfter:    10 * time.Minute,
		},
		Upstream: fixtureUpstream(upstream),
		Now:      func() time.Time { return testNow },
	}
}

func newTestApp(t *testing.T, upstream string) (*App, string) {
	t.Helper()
	cfg := testConfig(t, upstream)
	return New(cfg, discardLogger), cfg.SnapshotFile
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

func TestRefresh_AllVenues(t *testing.T) {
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
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if mode := info.Mode().Perm(); mode != 0o644 {
		t.Fatalf("snapshot file mode = %o, want 644 so the web server can read it", mode)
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
		`perp_markets_venue_markets{venue="bybit"} 5`,
		`perp_markets_venue_markets{venue="lighter"} 3`,
		`perp_markets_venue_filtered_markets{venue="lighter"} 1`,
		fmt.Sprintf("perp_markets_last_publish_unix %g", float64(testNow.Unix())),
		`perp_markets_fetch_errors_total{code="timeout",venue="bybit"} 0`,
	} {
		if !strings.Contains(metrics, want) {
			t.Errorf("/metrics lacks %s", want)
		}
	}
	for _, venue := range venueNames(sources(http.DefaultClient, fixtureUpstream(""))) {
		gauge := fmt.Sprintf("perp_markets_venue_filtered_markets{venue=%q} ", venue)
		if got := strings.Contains(metrics, gauge); got == referenceVenues[venue] {
			t.Errorf("/metrics has a filtered gauge for %s: %v, want it on unflagged venues only",
				venue, got)
		}
	}
}

func TestRefresh_VenueDown(t *testing.T) {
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
	if perVenue["binance"] != 0 || perVenue["bybit"] != 5 || perVenue["hyperliquid"] != 3 {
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
	metrics := get(t, a.handler, "/metrics")
	for _, want := range []string{
		`perp_markets_fetch_errors_total{code="upstream_status",venue="binance"} 1`,
		`perp_markets_venue_stale{venue="binance"} 1`,
		`perp_markets_venue_stale{venue="bybit"} 0`,
		fmt.Sprintf(`perp_markets_venue_last_success_unix{venue="bybit"} %g`,
			float64(testNow.Unix())),
	} {
		if !strings.Contains(metrics, want) {
			t.Errorf("/metrics lacks %s", want)
		}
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

func TestRefresh_PublishFails(t *testing.T) {
	t.Parallel()
	cfg := testConfig(t, fakeVenues(t, "").URL)
	cfg.SnapshotFile = filepath.Join(t.TempDir(), "missing", "snapshot.json")
	a := New(cfg, discardLogger)

	if err := a.Refresh(context.Background()); err == nil {
		t.Fatal("Refresh succeeded, want the write error")
	}

	rec := httptest.NewRecorder()
	a.handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/v1/snapshot", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("/v1/snapshot = %d, want 503 while the file is not written", rec.Code)
	}
	metrics := get(t, a.handler, "/metrics")
	if !strings.Contains(metrics, "\nperp_markets_last_publish_unix 0\n") {
		t.Error("/metrics reports a last publish time after a failed publish")
	}
	if strings.Contains(metrics, "perp_markets_venue_stale{") {
		t.Error("/metrics reports venue freshness after a failed publish")
	}
	if strings.Contains(metrics, "perp_markets_venue_filtered_markets{") {
		t.Error("/metrics reports filtered markets after a failed publish")
	}
}

func TestRun_RepollsAndRepublishes(t *testing.T) {
	t.Parallel()
	cfg := testConfig(t, fakeVenues(t, "").URL)
	cfg.Addr = "127.0.0.1:0"
	cfg.PollEvery = 10 * time.Millisecond
	cfg.PublishEvery = 10 * time.Millisecond
	start := cfg.Now()
	var ticks atomic.Int64
	cfg.Now = func() time.Time { return start.Add(time.Duration(ticks.Add(1)) * time.Second) }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- New(cfg, discardLogger).Run(ctx) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()

	first := waitForHyperliquidAsOf(t, cfg.SnapshotFile, time.Time{})
	waitForHyperliquidAsOf(t, cfg.SnapshotFile, first)
}

func waitForHyperliquidAsOf(t *testing.T, file string, after time.Time) time.Time {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if asOf := hyperliquidAsOf(file); asOf.After(after) {
			return asOf
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("published hyperliquid asOf never passed %s", after)
	return time.Time{}
}

func hyperliquidAsOf(file string) time.Time {
	written, err := os.ReadFile(file)
	if err != nil {
		return time.Time{}
	}
	var snap snapshot.Snapshot
	if err := json.Unmarshal(written, &snap); err != nil {
		return time.Time{}
	}
	for _, v := range snap.Venues {
		if v.Venue == "hyperliquid" && v.AsOf != nil {
			return *v.AsOf
		}
	}
	return time.Time{}
}

func TestRun_PublishesAfterFailedWrite(t *testing.T) {
	t.Parallel()
	cfg := testConfig(t, fakeVenues(t, "").URL)
	dir := filepath.Join(t.TempDir(), "public")
	cfg.SnapshotFile = filepath.Join(dir, "snapshot.json")
	cfg.Addr = "127.0.0.1:0"
	cfg.PollEvery = time.Hour
	cfg.PublishEvery = 10 * time.Millisecond
	failed := &logLine{match: []byte(`msg="publish failed"`), seen: make(chan struct{})}
	logger := slog.New(slog.NewTextHandler(failed, nil))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- New(cfg, logger).Run(ctx) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()

	select {
	case <-failed.seen:
	case <-time.After(5 * time.Second):
		t.Fatal("no failed periodic publish logged")
	}
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}

	waitForHyperliquidAsOf(t, cfg.SnapshotFile, time.Time{})
}

type logLine struct {
	match []byte
	seen  chan struct{}
	once  sync.Once
}

func (l *logLine) Write(p []byte) (int, error) {
	if bytes.Contains(p, l.match) {
		l.once.Do(func() { close(l.seen) })
	}
	return len(p), nil
}

package main

import (
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func ts(s string) float64 {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		panic(err)
	}
	return float64(t.UnixMilli()) / 1000
}

func load(t *testing.T, name string) Watch {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	w, err := Decode(b)
	if err != nil {
		t.Fatal(err)
	}
	return w
}

// get returns the value of metric n for provider p ("" for unlabelled), and whether it was exported.
func get(samples []Sample, n, p string) (float64, bool) {
	for _, s := range samples {
		if s.Name != n {
			continue
		}
		if p == "" && len(s.Labels) == 0 {
			return s.Value, true
		}
		for _, l := range s.Labels {
			if l[0] == "provider" && l[1] == p {
				return s.Value, true
			}
		}
	}
	return 0, false
}

func want(t *testing.T, samples []Sample, n, p string, v float64) {
	t.Helper()
	got, ok := get(samples, n, p)
	if !ok || got != v {
		t.Errorf("%s{provider=%q} = %v (exported %v), want %v", n, p, got, ok, v)
	}
}

func absent(t *testing.T, samples []Sample, n, p string) {
	t.Helper()
	if got, ok := get(samples, n, p); ok {
		t.Errorf("%s{provider=%q} = %v, want not exported", n, p, got)
	}
}

// Fixture 1: the shape of the live data on Dec 14, 2026.
func TestLive(t *testing.T) {
	now := ts("2026-12-14T21:00:00Z")
	s := Compute(load(t, "live.json"), now)

	want(t, s, "ocb_reserve_publication_lag_seconds", "usdg", math.Round(ts("2026-12-10T20:52:07.380Z")-ts("2026-10-31T23:59:59Z")))
	absent(t, s, "ocb_reserve_publication_lag_seconds", "usdc") // backfilled: no lag
	want(t, s, "ocb_reserve_report_age_seconds", "usdt", 6469201)
	want(t, s, "ocb_reserve_report_change_events", "usdc", 1) // CHANGED counts
	want(t, s, "ocb_reserve_report_change_events", "usdg", 0) // NEW doesn't
	for _, p := range []string{"usdc", "usdg", "usdt"} {
		want(t, s, "ocb_reserve_report_valid", p, 1)
	}
	want(t, s, "ocb_reserve_watch_updated_timestamp_seconds", "", ts("2026-12-14T02:29:10.820Z"))

	txt := Render(s)
	for _, line := range []string{
		"# TYPE ocb_reserve_publication_lag_seconds gauge",
		`ocb_reserve_publication_lag_seconds{provider="usdg",issuer="paxos",asset="USDG",region="global"} 3444728`,
	} {
		if !strings.Contains(txt, line) {
			t.Errorf("render missing %q", line)
		}
	}
}

// Fixture 2: the edge cases that decide what reaches the board.
func TestEdge(t *testing.T) {
	now := ts("2026-12-15T12:00:00Z")
	end := ts("2026-11-30T23:59:59Z")
	s := Compute(load(t, "edge.json"), now)

	// several records: the newest is the one whose fingerprint matches latestListed, case-insensitive
	want(t, s, "ocb_reserve_report_age_seconds", "usdc", math.Round(now-end))
	want(t, s, "ocb_reserve_publication_lag_seconds", "usdc", math.Round(ts("2026-12-12T08:00:00Z")-end))
	want(t, s, "ocb_reserve_reports_sealed", "usdc", 2)
	want(t, s, "ocb_reserve_report_change_events", "usdc", 1)  // confirmed REMOVED counts
	want(t, s, "ocb_reserve_report_change_events", "pyusd", 0) // unconfirmed change doesn't

	// found but not sealed: still valid, flagged unsealed
	want(t, s, "ocb_reserve_report_latest_found", "pyusd", 1)
	want(t, s, "ocb_reserve_report_latest_sealed", "pyusd", 0)
	want(t, s, "ocb_reserve_reports_sealed", "pyusd", 0)
	want(t, s, "ocb_reserve_report_valid", "pyusd", 1)

	// invalid rows: missing backfilled, future period end, unparseable period end, seen before period end
	for _, p := range []string{"usdp", "usdg", "usdt", "kraken-por"} {
		want(t, s, "ocb_reserve_report_valid", p, 0)
		absent(t, s, "ocb_reserve_report_age_seconds", p)
		absent(t, s, "ocb_reserve_publication_lag_seconds", p)
	}

	for _, x := range s { // unknown source id ignored; no negative durations
		for _, l := range x.Labels {
			if l[0] == "provider" && l[1] == "eurc" {
				t.Errorf("unknown source exported: %v", x)
			}
		}
		if strings.HasSuffix(x.Name, "_seconds") && len(x.Labels) > 0 && x.Value < 0 {
			t.Errorf("negative duration: %v", x)
		}
	}
}

func TestLatestNotFound(t *testing.T) {
	w, err := Decode([]byte(`{"sources":[{"id":"usdc","latestListed":{"fingerprint":"0xnone"}}],"records":[],"changes":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	s := Compute(w, ts("2026-12-15T12:00:00Z"))
	want(t, s, "ocb_reserve_report_latest_found", "usdc", 0)
	want(t, s, "ocb_reserve_report_valid", "usdc", 0)
}

func TestStrictTimestamps(t *testing.T) {
	if ToSec("2026-10-31T23:59:59Z") != ts("2026-10-31T23:59:59Z") {
		t.Error("valid UTC timestamp rejected")
	}
	for _, bad := range []any{"2026-10-31", "2026-10-31T23:59:59+02:00", "September 30, 2026", nil, 1.5} {
		if !math.IsNaN(ToSec(bad)) {
			t.Errorf("accepted %v", bad)
		}
	}
}

// F4: a truncated or null watch.json is a failed poll, never an empty Watch that replaces the good copy.
func TestMalformedShapes(t *testing.T) {
	for _, body := range []string{
		`[1,2]`,
		`null`,
		`{"sources":"x","records":[],"changes":[]}`,
		`{"sources":[],"records":[]}`,                // changes missing
		`{"sources":[],"records":[],"changes":null}`, // changes null
		`{"sources":[],"records":null,"changes":[]}`,
		`{"records":[],"changes":[]}`,
	} {
		if _, err := Decode([]byte(body)); err == nil {
			t.Errorf("accepted %s", body)
		}
	}
	// Empty arrays are a valid (if empty) Watch: every declared issuer exports valid = 0 and no age.
	w, err := Decode([]byte(`{"sources":[],"records":[],"changes":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	s := Compute(w, ts("2026-12-15T12:00:00Z"))
	for _, p := range SourceIDs {
		want(t, s, "ocb_reserve_report_valid", p, 0)
		absent(t, s, "ocb_reserve_report_age_seconds", p)
	}
}

// F4: a declared source missing from watch.json (e.g. renamed) still exports valid = 0 instead of vanishing.
func TestMissingDeclaredSource(t *testing.T) {
	s := Compute(load(t, "live.json"), ts("2026-12-14T21:00:00Z")) // lists only usdc, usdg, usdt
	for _, p := range []string{"pyusd", "usdp", "kraken-por"} {
		want(t, s, "ocb_reserve_report_valid", p, 0)
		want(t, s, "ocb_reserve_report_latest_found", p, 0)
		absent(t, s, "ocb_reserve_report_age_seconds", p)
		absent(t, s, "ocb_reserve_report_valid_timestamp_seconds", p)
	}
	// Output follows SourceIDs, whatever the order in watch.json.
	var order []string
	for _, x := range s {
		if x.Name == "ocb_reserve_report_valid" {
			order = append(order, x.Labels[0][1])
		}
	}
	if strings.Join(order, ",") != strings.Join(SourceIDs, ",") {
		t.Errorf("order %v, want %v", order, SourceIDs)
	}
}

// F3: the per-issuer freshness stamp equals updatedAt and exists only while the row is valid.
func TestValidTimestamp(t *testing.T) {
	s := Compute(load(t, "live.json"), ts("2026-12-14T21:00:00Z"))
	for _, p := range []string{"usdc", "usdg", "usdt"} {
		want(t, s, "ocb_reserve_report_valid_timestamp_seconds", p, ts("2026-12-14T02:29:10.820Z"))
	}
	e := Compute(load(t, "edge.json"), ts("2026-12-15T12:00:00Z"))
	want(t, e, "ocb_reserve_report_valid_timestamp_seconds", "usdc", ts("2026-12-15T02:00:00Z"))
	for _, p := range []string{"usdp", "usdg", "usdt", "kraken-por"} {
		absent(t, e, "ocb_reserve_report_valid_timestamp_seconds", p)
	}
	// An updatedAt in the future carries no freshness: no stamp at all, so the health check alerts.
	w := load(t, "live.json")
	w.UpdatedAt = "2026-12-20T00:00:00Z"
	f := Compute(w, ts("2026-12-14T21:00:00Z"))
	absent(t, f, "ocb_reserve_watch_updated_timestamp_seconds", "")
	absent(t, f, "ocb_reserve_report_valid_timestamp_seconds", "usdc")
	want(t, f, "ocb_reserve_report_valid", "usdc", 1)
}

// periodEnd and backfilled fall back to latestListed when the record doesn't carry them.
func TestLatestListedFallback(t *testing.T) {
	w, err := Decode([]byte(`{"updatedAt":"2026-12-15T02:00:00Z","sources":[{"id":"usdc","latestListed":{"fingerprint":"0xAB","periodEnd":"2026-11-30T23:59:59Z","backfilled":false}}],` +
		`"records":[{"source":"usdc","fingerprint":"0xab","firstSeenAt":"2026-12-10T00:00:00Z","block":1,"tx":"0x1"}],"changes":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	now := ts("2026-12-15T12:00:00Z")
	s := Compute(w, now)
	want(t, s, "ocb_reserve_report_valid", "usdc", 1)
	want(t, s, "ocb_reserve_report_age_seconds", "usdc", math.Round(now-ts("2026-11-30T23:59:59Z")))
	want(t, s, "ocb_reserve_publication_lag_seconds", "usdc", math.Round(ts("2026-12-10T00:00:00Z")-ts("2026-11-30T23:59:59Z")))
}

func TestSeenInFuture(t *testing.T) {
	w, err := Decode([]byte(`{"updatedAt":"2026-12-15T02:00:00Z","sources":[{"id":"usdc","latestListed":{"fingerprint":"0xab"}}],` +
		`"records":[{"source":"usdc","fingerprint":"0xab","periodEnd":"2026-11-30T23:59:59Z","backfilled":false,"firstSeenAt":"2026-12-16T00:00:00Z"}],"changes":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	s := Compute(w, ts("2026-12-15T12:00:00Z"))
	want(t, s, "ocb_reserve_report_valid", "usdc", 0)
	absent(t, s, "ocb_reserve_report_age_seconds", "usdc")
}

func TestDuplicateSourceID(t *testing.T) {
	w, err := Decode([]byte(`{"updatedAt":"2026-12-15T02:00:00Z","sources":[{"id":"usdc","latestListed":{"fingerprint":"0xab"}},{"id":"usdc","latestListed":{"fingerprint":"0xnone"}}],` +
		`"records":[{"source":"usdc","fingerprint":"0xab","periodEnd":"2026-11-30T23:59:59Z","backfilled":false,"firstSeenAt":"2026-12-10T00:00:00Z"}],"changes":[]}`))
	if err != nil {
		t.Fatal(err)
	}
	s := Compute(w, ts("2026-12-15T12:00:00Z"))
	want(t, s, "ocb_reserve_report_valid", "usdc", 1)
	want(t, s, "ocb_reserve_report_latest_found", "usdc", 1)
}

// poll keeps the last good copy on a non-200, a null body or a truncated file, and counts each failure.
func TestPoll(t *testing.T) {
	good, err := os.ReadFile("testdata/live.json")
	if err != nil {
		t.Fatal(err)
	}
	steps := []struct {
		status int
		body   string
	}{
		{200, string(good)},
		{500, string(good)},
		{200, `null`},
		{200, `{"updatedAt":"2026-12-15T02:00:00Z","sources":[],"records":[]}`},
	}
	i := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(steps[i].status)
		w.Write([]byte(steps[i].body))
	}))
	defer srv.Close()

	st := &state{maxAgeSec: 3 * 3600}
	client := srv.Client()
	st.poll(client, srv.URL)
	if st.watch == nil || st.lastSuccessSec == 0 || st.pollErrors != 0 {
		t.Fatalf("good poll not kept: watch=%v success=%v errors=%v", st.watch != nil, st.lastSuccessSec, st.pollErrors)
	}
	first, firstOK := st.watch, st.lastSuccessSec
	for i = 1; i < len(steps); i++ {
		st.poll(client, srv.URL)
		if st.watch != first || st.lastSuccessSec != firstOK {
			t.Errorf("step %d replaced the last good copy", i)
		}
		if st.pollErrors != float64(i) {
			t.Errorf("step %d: poll errors %v, want %d", i, st.pollErrors, i)
		}
	}
	if !st.healthy(firstOK + 3600) {
		t.Error("unhealthy one hour after a good poll")
	}
	if st.healthy(firstOK + 4*3600) {
		t.Error("still healthy four hours after the last good poll")
	}
	if (&state{maxAgeSec: 3600}).healthy(firstOK) {
		t.Error("healthy before any poll")
	}
}

func TestAgeAtScrapeTime(t *testing.T) {
	w := load(t, "live.json")
	now := ts("2026-12-14T21:00:00Z")
	st := &state{watch: &w, lastSuccessSec: now, pollErrors: 1}
	txt := st.metrics(now + 3600)
	for _, line := range []string{
		`ocb_reserve_report_age_seconds{provider="usdt",issuer="tether",asset="USDT",region="global"} 6472801`,
		"ocb_reserve_harness_poll_errors_total 1",
	} {
		if !strings.Contains(txt, line) {
			t.Errorf("metrics missing %q", line)
		}
	}
}

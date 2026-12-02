package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// A counter source restating its window as zero must clear the entry, not
// leave the last non-zero figure published until it ages out a day later.
func TestSlidingWindowRemove(t *testing.T) {
	w := NewSlidingWindow(24 * time.Hour)
	now := time.Now().UnixMilli()
	w.Upsert("nado:BTC:window", now, 26033.19)
	w.Add("ev1", now, 10)
	if !w.Remove("nado:BTC:window") {
		t.Fatal("Remove of a held key should report true")
	}
	if w.Remove("nado:BTC:window") {
		t.Fatal("Remove of an absent key should report false")
	}
	if got := w.Sum(); got != 10 {
		t.Fatalf("Sum = %v, want 10 after removal", got)
	}
	// The index survives the compaction: the remaining key still upserts in
	// place rather than appending a duplicate.
	w.Upsert("ev1", now, 25)
	if got, n := w.Sum(), w.Len(); got != 25 || n != 1 {
		t.Fatalf("Sum=%v Len=%d after upsert on the survivor, want 25 and 1", got, n)
	}
}

// aggregateSource hands the runner one windowed figure, then zero.
type aggregateSource struct{ liq float64 }

func (s *aggregateSource) HasLiquidationSource() bool { return true }
func (s *aggregateSource) FetchOI(string) (float64, error) {
	return 1e6, nil
}
func (s *aggregateSource) FetchVolume24hUSD(string) (float64, error) { return 5e6, nil }
func (s *aggregateSource) FetchLiquidationsSince(string, int64) ([]LiqEvent, error) {
	return []LiqEvent{{Key: "agg:window", NotionalUSD: s.liq, TimestampMs: time.Now().UnixMilli(), Bucket: true, Aggregate: true}}, nil
}

func TestRunTick_ZeroRestatementClearsTheWindow(t *testing.T) {
	src := &aggregateSource{liq: 26033.19}
	va := VenueAsset{Venue: "testagg", Asset: "BTC", Source: src}
	st := newPairState()
	since := time.Now().Add(-24 * time.Hour).UnixMilli()

	if !runTick(va, st, since, 5*time.Minute) {
		t.Fatal("first tick should succeed")
	}
	if got := st.window.Sum(); got < 26033 || got > 26034 {
		t.Fatalf("window = %v, want the aggregate figure", got)
	}
	if !st.noEventDetail {
		t.Fatal("an aggregate row must be marked as carrying no event detail")
	}

	src.liq = 0
	if !runTick(va, st, since, 5*time.Minute) {
		t.Fatal("second tick should succeed")
	}
	if got := st.window.Sum(); got != 0 {
		t.Fatalf("window = %v after a zero restatement, want 0", got)
	}
	if !st.noEventDetail {
		t.Fatal("the no-event-detail mark must stick across a tick with a zero figure")
	}
}

type flakySource struct {
	liqErr, oiErr, volErr error
	zeroVol, zeroOI       bool
	noFeed                bool
}

func (s *flakySource) HasLiquidationSource() bool { return !s.noFeed }

func (s *flakySource) FetchOI(string) (float64, error) {
	if s.oiErr != nil {
		return 0, s.oiErr
	}
	if s.zeroOI {
		return 0, nil
	}
	return 1e6, nil
}

func (s *flakySource) FetchVolume24hUSD(string) (float64, error) {
	if s.volErr != nil || s.zeroVol {
		return 0, s.volErr
	}
	return 5e6, nil
}

func (s *flakySource) FetchLiquidationsSince(string, int64) ([]LiqEvent, error) {
	now := time.Now().UnixMilli()
	return []LiqEvent{{Key: fmt.Sprintf("flaky:%d", now), NotionalUSD: 1000, TimestampMs: now}},
		s.liqErr
}

func TestRunTick_RateInputs(t *testing.T) {
	failed := errors.New("read failed")
	since := time.Now().Add(-time.Hour)
	hole := &partialWindowError{OldestReadMs: since.Add(30 * time.Minute).UnixMilli(), Cap: 1}
	overlap := &partialWindowError{OldestReadMs: since.Add(-time.Hour).UnixMilli(), Cap: 1}
	lateRow := &partialWindowError{SkippedRowMs: since.Add(-10 * time.Minute).UnixMilli()}
	cases := []struct {
		name    string
		src     flakySource
		wantOK  bool
		wantLiq bool
		wantVol bool
	}{
		{"open interest fails", flakySource{oiErr: failed}, true, true, true},
		{"open interest reads zero", flakySource{zeroOI: true}, true, true, true},
		{"volume read fails", flakySource{volErr: failed}, true, true, false},
		{"volume reads zero", flakySource{zeroVol: true}, true, true, false},
		{"liquidation read fails", flakySource{liqErr: failed}, false, false, true},
		{"capped read leaves a hole", flakySource{liqErr: hole}, true, false, true},
		{"capped read inside the overlap", flakySource{liqErr: overlap}, true, true, true},
		{"unreadable row inside the overlap", flakySource{liqErr: lateRow}, true, false, true},
		{"no feed, OI read", flakySource{noFeed: true}, true, false, true},
		{"no feed, OI fails", flakySource{noFeed: true, oiErr: failed}, false, false, true},
		{"no feed, OI reads zero", flakySource{noFeed: true, zeroOI: true}, false, false, true},
	}
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			venue := fmt.Sprintf("flaky%d", i)
			first := &flakySource{noFeed: tc.src.noFeed}
			va := VenueAsset{Venue: venue, Asset: "ETH", Source: first}
			st := newPairState()
			runTick(va, st, since.UnixMilli(), 5*time.Minute)

			va.Source = &tc.src
			if got := runTick(va, st, since.UnixMilli(), 5*time.Minute); got != tc.wantOK {
				t.Errorf("tick ok = %v, want %v", got, tc.wantOK)
			}
			if _, got := gaugeLookup(t, liqVolume, row(venue, "ETH")); got != tc.wantLiq {
				t.Errorf("liquidated 24h published = %v, want %v", got, tc.wantLiq)
			}
			if _, got := gaugeLookup(t, liqVenueVolume, row(venue, "ETH")); got != tc.wantVol {
				t.Errorf("venue volume published = %v, want %v", got, tc.wantVol)
			}
		})
	}
}

func TestRunTick_UnreadEdgeKeepsTheNewer(t *testing.T) {
	since := time.Now().Add(-time.Hour)
	capped := since.Add(10 * time.Minute).UnixMilli()
	skipped := since.Add(20 * time.Minute).UnixMilli()
	read := &partialWindowError{OldestReadMs: capped, SkippedRowMs: skipped, Cap: 1}
	va := VenueAsset{Venue: "flakyedge", Asset: "ETH", Source: &flakySource{liqErr: read}}
	st := newPairState()

	runTick(va, st, since.UnixMilli(), 5*time.Minute)

	if st.unreadBeforeMs != skipped {
		t.Errorf("unread edge = %d, want the skipped row at %d", st.unreadBeforeMs, skipped)
	}
}

func TestRunTick_OIOutageWithdrawsGauges(t *testing.T) {
	va := VenueAsset{Venue: "flakyoi", Asset: "ETH",
		Source: &flakySource{oiErr: errors.New("read failed")}}
	st := newPairState()
	stale := time.Now().Add(-25 * time.Hour).UnixMilli()
	for i := range minOISamples {
		st.oi.Add(stale+int64(i), 1e6)
	}
	gauges := map[string]*prometheus.GaugeVec{"peak": liqOpenInterestPeak,
		"avg": liqOpenInterestAvg, "trough": liqOpenInterestTrough}
	for _, g := range gauges {
		g.WithLabelValues(va.Venue, va.Asset).Set(1e6)
	}

	runTick(va, st, time.Now().Add(-time.Hour).UnixMilli(), 5*time.Minute)

	for name, g := range gauges {
		if _, got := gaugeLookup(t, g, row(va.Venue, va.Asset)); got {
			t.Errorf("%s OI still published after a day without an OI read", name)
		}
	}
}

func dropReadTimes(t *testing.T, path string) {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var file map[string]json.RawMessage
	if err := json.Unmarshal(raw, &file); err != nil {
		t.Fatal(err)
	}
	delete(file, "liq_read")
	raw, err = json.Marshal(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestRunTick_CappedReadAfterRestore(t *testing.T) {
	now := time.Now()
	ago := func(h float64) int64 {
		return now.Add(-time.Duration(h * float64(time.Hour))).UnixMilli()
	}
	cases := []struct {
		name          string
		readThroughMs int64
		unreadEdgeMs  int64
		failedBoots   int
		legacyState   bool
		wantPublished bool
	}{
		{"restored window covers the unread rows", ago(0.1), 0, 0, false, true},
		{"pair was failing when saved", ago(3), 0, 0, false, false},
		{"saved window had its own unread edge", ago(0.1), ago(4), 0, false, false},
		{"saved unread edge has aged out", ago(0.1), ago(25), 0, false, true},
		{"a boot without a read keeps the saved window", ago(0.1), 0, 1, false, true},
		{"state file without read times", ago(0.1), 0, 0, true, false},
	}
	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "windows.json")
			va := VenueAsset{Venue: fmt.Sprintf("flakyrestore%d", i), Asset: "ETH"}
			before := &pairRuntime{va: va, st: newPairState(), sinceMs: tc.readThroughMs}
			before.st.unreadBeforeMs = tc.unreadEdgeMs
			before.st.window.AddEvent(LiqEvent{Key: "tx:1", NotionalUSD: 5000,
				TimestampMs: ago(20)})
			newOIStateStore(path).save([]*pairRuntime{before}, now)
			if tc.legacyState {
				dropReadTimes(t, path)
			}

			st := newPairState()
			newOIStateStore(path).restoreLiq(va.Venue, va.Asset, st, now.UnixMilli())
			for range tc.failedBoots {
				failing := &pairRuntime{va: va, st: st, sinceMs: ago(24)}
				newOIStateStore(path).save([]*pairRuntime{failing}, now)
				st = newPairState()
				newOIStateStore(path).restoreLiq(va.Venue, va.Asset, st, now.UnixMilli())
			}
			va.Source = &flakySource{liqErr: &partialWindowError{OldestReadMs: ago(2), Cap: 1}}
			runTick(va, st, ago(24), 5*time.Minute)

			_, got := gaugeLookup(t, liqVolume, row(va.Venue, va.Asset))
			if got != tc.wantPublished {
				t.Errorf("liquidated 24h published = %v, want %v", got, tc.wantPublished)
			}
		})
	}
}

func TestRunTick_MedianLeverageWithdrawn(t *testing.T) {
	va := VenueAsset{Venue: "flakylev", Asset: "ETH", Source: &flakySource{}}
	liqMedianLeverage.WithLabelValues(va.Venue, va.Asset).Set(25)

	runTick(va, newPairState(), time.Now().Add(-time.Hour).UnixMilli(), 5*time.Minute)

	if _, got := gaugeLookup(t, liqMedianLeverage, row(va.Venue, va.Asset)); got {
		t.Error("median leverage still published with no leveraged liquidation in the window")
	}
}

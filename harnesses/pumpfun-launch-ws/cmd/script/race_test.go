package main

import (
	"testing"
	"time"
)

var (
	t0     = time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	shred  = feedKey{provider: "pumpdata", commitment: "shred"}
	cfm    = feedKey{provider: "pumpdata", commitment: "confirmed"}
	proc   = feedKey{provider: "pumpdata", commitment: "processed"}
	pp     = feedKey{provider: "pumpportal", commitment: "processed"}
	cohort = []feedKey{shred, cfm, proc, pp}
)

// newBook returns a race book with an injectable clock so tests drive time
// forward by hand.
func newBook(t *testing.T) (*RaceBook, *time.Time) {
	t.Helper()
	now := t0
	book := NewRaceBook(cohort, func() time.Time { return now })
	return book, &now
}

// gt emits a ground truth launch at the given wall clock.
func gt(mint string, at time.Time) gtLaunch {
	return gtLaunch{mint: mint, at: at}
}

// The core race: shred reports before the chain confirms (negative lag vs
// chain), confirmed lands after, pumpportal last. Lag vs chain is the
// headline and keeps its sign; lag vs first is measured within the feed's
// commitment class, so each row alone in its class reads 0.
func TestLagVsFirstAndChain(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveArrival(shred, "mintA", t0.Add(-2*time.Second), false)
	book.ObserveArrival(cfm, "mintA", t0.Add(1*time.Second), false)
	book.ObserveArrival(pp, "mintA", t0.Add(3*time.Second), false)

	*now = t0.Add(10 * time.Second)
	st := book.Publish()

	wantChain := map[feedKey]float64{shred: -2000, cfm: 1000, pp: 3000}
	for k, want := range wantChain {
		got := st.LagVsChain[k]
		if len(got) != 1 || got[0] != want {
			t.Errorf("lag vs chain %s = %v, want [%v] (signed: shred reads negative)", k, got, want)
		}
	}
	// Each arriving row is alone in its commitment class, so each wins it:
	// lag-vs-first reads 0 for all three.
	wantFirst := map[feedKey]float64{shred: 0, cfm: 0, pp: 0}
	for k, want := range wantFirst {
		got := st.LagVsFirst[k]
		if len(got) != 1 || got[0] != want {
			t.Errorf("lag vs first %s = %v, want [%v]", k, got, want)
		}
	}
	if st.CoveragePct[cfm] != 100 || st.FirstSharePct[shred] != 100 || st.FirstSharePct[cfm] != 100 {
		t.Errorf("coverage/first share wrong: coverage=%v first=%v", st.CoveragePct, st.FirstSharePct)
	}
}

// First share and lag-vs-first are decided within a commitment class
// only: shred leads every class by construction, so it must not take
// first share from the processed rows, and the processed rows are scored
// against each other.
func TestFirstShareWithinClass(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	// shred reports first overall, then the two processed rows.
	book.ObserveArrival(shred, "mintA", t0.Add(-2*time.Second), false)
	book.ObserveArrival(proc, "mintA", t0.Add(1*time.Second), false)
	book.ObserveArrival(pp, "mintA", t0.Add(3*time.Second), false)

	*now = t0.Add(10 * time.Second)
	st := book.Publish()

	// Lag-vs-first inside the processed class: proc leads it, pp is 2 s
	// behind; shred is alone in its class and reads 0.
	wantFirst := map[feedKey]float64{shred: 0, proc: 0, pp: 2000}
	for k, want := range wantFirst {
		got := st.LagVsFirst[k]
		if len(got) != 1 || got[0] != want {
			t.Errorf("lag vs first %s = %v, want [%v]", k, got, want)
		}
	}
	// First share splits between the rows of the same class: proc won the
	// processed class, pp reads 0, and shred's overall lead does not zero
	// the processed rows.
	if st.FirstSharePct[proc] != 100 || st.FirstSharePct[pp] != 0 || st.FirstSharePct[shred] != 100 {
		t.Errorf("first share wrong: proc=%v pp=%v shred=%v", st.FirstSharePct[proc], st.FirstSharePct[pp], st.FirstSharePct[shred])
	}
}

// The miss rule: the deadline runs from the ground truth receipt alone,
// never from the first feed report. A feed with no report by gtAt + 30s is
// a miss. A feed that was disconnected when the launch became reportable is
// still a miss (counted separately), not an exclusion.
func TestMissRule(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveGT(gt("mintB", t0))
	// pp was down before both launches became reportable.
	book.ObserveDisconnect(pp, t0.Add(-time.Minute))

	*now = t0.Add(31 * time.Second) // miss window closed
	st := book.Publish()

	// Nobody reported anything: every cohort feed misses both launches.
	for _, k := range cohort {
		if st.MissedNew[k] != 2 {
			t.Errorf("%s missed = %d, want 2", k, st.MissedNew[k])
		}
	}
	// pp's misses happened while disconnected, so they are also counted
	// as missed-while-disconnected. The others were up: not disconnected.
	if st.MissedDiscNew[pp] != 2 {
		t.Errorf("pp missed-while-disconnected = %d, want 2", st.MissedDiscNew[pp])
	}
	if st.MissedDiscNew[cfm] != 0 || st.MissedDiscNew[shred] != 0 {
		t.Errorf("connected feeds must not count disconnect misses: cfm=%d shred=%d", st.MissedDiscNew[cfm], st.MissedDiscNew[shred])
	}
}

// A replayed (catch-up) report is a recovery, not coverage: it counts in
// recovered_total, never in coverage, never in latency, and the miss rule
// excludes it instead of counting it clean.
func TestReplayToRecovered(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveArrival(cfm, "mintA", t0.Add(5*time.Second), true) // replayed

	*now = t0.Add(10 * time.Second)
	st := book.Publish()

	if st.RecoveredNew[cfm] != 1 {
		t.Errorf("recovered = %d, want 1", st.RecoveredNew[cfm])
	}
	if len(st.LagVsFirst[cfm]) != 0 || len(st.LagVsChain[cfm]) != 0 {
		t.Errorf("replayed report must not produce latency observations: %v %v", st.LagVsFirst[cfm], st.LagVsChain[cfm])
	}
	if st.CoveragePct[cfm] != 0 {
		t.Errorf("replayed report must not count for coverage, got %v", st.CoveragePct[cfm])
	}

	// The miss rule: cfm did deliver (replayed), so it is excluded, not
	// missed and not clean.
	*now = t0.Add(31 * time.Second)
	st = book.Publish()
	if st.ExcludedNew[cfm] != 1 {
		t.Errorf("excluded = %d, want 1", st.ExcludedNew[cfm])
	}
	if st.MissedNew[cfm] != 0 {
		t.Errorf("missed = %d, want 0 (replayed delivery)", st.MissedNew[cfm])
	}
}

// Recovery is counted once per (mint, feed): a second catch-up delivery of
// the same launch (another reconnect replaying it) must not count again,
// and a replay after a live report is not a recovery at all.
func TestRecoveryCountedOnce(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveArrival(cfm, "mintA", t0.Add(5*time.Second), true) // replayed
	book.ObserveArrival(cfm, "mintA", t0.Add(6*time.Second), true) // replayed again

	*now = t0.Add(10 * time.Second)
	st := book.Publish()
	if st.RecoveredNew[cfm] != 1 {
		t.Errorf("recovered = %d, want 1 (a second catch-up delivery is not a second recovery)", st.RecoveredNew[cfm])
	}

	// A replay after the feed already reported live is not a recovery.
	book.ObserveGT(gt("mintB", t0))
	book.ObserveArrival(pp, "mintB", t0.Add(1*time.Second), false)
	book.ObserveArrival(pp, "mintB", t0.Add(2*time.Second), true)
	*now = t0.Add(10 * time.Second)
	st = book.Publish()
	if st.RecoveredNew[pp] != 0 {
		t.Errorf("recovered = %d, want 0 (replay after a live report)", st.RecoveredNew[pp])
	}
}

// Latency must not be observed twice: Publish runs every 30s and the same
// arrival must contribute exactly one histogram observation.
func TestLatencyObservedOnce(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveArrival(pp, "mintA", t0.Add(1*time.Second), false)

	*now = t0.Add(10 * time.Second)
	st := book.Publish()
	if len(st.LagVsFirst[pp]) != 1 {
		t.Fatalf("first publish observations = %d, want 1", len(st.LagVsFirst[pp]))
	}
	*now = t0.Add(40 * time.Second)
	st = book.Publish()
	if len(st.LagVsFirst[pp]) != 0 {
		t.Errorf("second publish re-observed: %v", st.LagVsFirst[pp])
	}
}

// The miss deadline is the ground truth receipt plus 30s, and only that:
// a feed that reports long before the chain confirms is scored against the
// chain's clock, not the feed's own. Here cfm arrives 25s after gtAt, well
// inside the deadline, so it reads clean even though shred reported 10s
// before the chain did.
func TestScoreStartUsesGTOnly(t *testing.T) {
	book, now := newBook(t)
	book.ObserveArrival(shred, "mintA", t0.Add(-10*time.Second), false)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveArrival(cfm, "mintA", t0.Add(25*time.Second), false)

	*now = t0.Add(31 * time.Second)
	st := book.Publish()
	if st.MissedNew[cfm] != 0 {
		t.Errorf("cfm missed = %d, want 0 (deadline is gtAt+30s, arrival was 25s after gt)", st.MissedNew[cfm])
	}
	if got := st.LagVsChain[cfm]; len(got) != 1 || got[0] != 25000 {
		t.Errorf("cfm lag vs chain = %v, want [25000]", got)
	}
}

// A late arrival (after the miss deadline) is a miss for the race but a
// coverage hit, and contributes no latency observation.
func TestLateArrivalIsMissButCoverageHit(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))

	*now = t0.Add(31 * time.Second) // deadline t0+30s closes, nothing arrived
	st := book.Publish()
	if st.MissedNew[cfm] != 1 {
		t.Fatalf("missed = %d, want 1", st.MissedNew[cfm])
	}

	book.ObserveArrival(cfm, "mintA", t0.Add(40*time.Second), false)
	*now = t0.Add(41 * time.Second)
	st = book.Publish()
	if st.MissedNew[cfm] != 0 {
		t.Errorf("miss counted twice: %d", st.MissedNew[cfm])
	}
	if st.CoveragePct[cfm] != 100 {
		t.Errorf("late live arrival must count for coverage, got %v", st.CoveragePct[cfm])
	}
	if len(st.LagVsFirst[cfm]) != 0 || len(st.LagVsChain[cfm]) != 0 {
		t.Errorf("late arrival must not produce latency observations: %v", st.LagVsFirst[cfm])
	}
}

// A mint the feeds reported but the chain never confirmed leaves the book
// after the grace period and is counted as unconfirmed, not as a launch.
func TestUnconfirmedDropped(t *testing.T) {
	book, now := newBook(t)
	book.ObserveArrival(shred, "mintX", t0, false) // shred intent that reverts

	*now = t0.Add(6 * time.Minute) // past the 5m grace
	st := book.Publish()
	if st.UnconfirmedNew[shred] != 1 {
		t.Errorf("unconfirmed = %d, want 1", st.UnconfirmedNew[shred])
	}
	if _, still := book.recs["mintX"]; still {
		t.Error("unconfirmed mint should leave the book")
	}
	if st.LaunchesTotal != 0 {
		t.Errorf("launches = %d, want 0 (nothing was confirmed)", st.LaunchesTotal)
	}
}

// Coverage denominator counts chain-confirmed launches only, backfilled or
// not. A backfilled launch nobody reported drags coverage down like any
// other launch.
func TestCoverageDenominator(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveGT(gt("mintB", t0))
	book.ObserveArrival(pp, "mintA", t0.Add(2*time.Second), false)
	// mintB: nobody reported it.

	*now = t0.Add(5 * time.Second)
	st := book.Publish()
	if st.CoveragePct[pp] != 50 {
		t.Errorf("coverage = %v, want 50", st.CoveragePct[pp])
	}
	if st.LaunchesTotal != 2 {
		t.Errorf("launches = %d, want 2", st.LaunchesTotal)
	}
}

// Disconnect windows: a launch whose ground truth receipt falls inside a
// disconnect window is excluded from latency for that feed even if a live
// report shows up afterwards.
func TestDisconnectExcludesLatency(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveDisconnect(cfm, t0.Add(-time.Minute))
	book.ObserveArrival(cfm, "mintA", t0.Add(2*time.Second), false)

	*now = t0.Add(10 * time.Second)
	st := book.Publish()
	if len(st.LagVsFirst[cfm]) != 0 || len(st.LagVsChain[cfm]) != 0 {
		t.Errorf("launch during disconnect must not produce latency: %v", st.LagVsFirst[cfm])
	}
	if st.ExcludedNew[cfm] != 0 {
		// The exclusion is counted by the miss rule once the window
		// closes, not before.
		t.Errorf("excluded counted too early: %d", st.ExcludedNew[cfm])
	}
	*now = t0.Add(31 * time.Second)
	st = book.Publish()
	if st.ExcludedNew[cfm] != 1 {
		t.Errorf("excluded = %d, want 1", st.ExcludedNew[cfm])
	}
	if st.MissedNew[cfm] != 0 {
		t.Errorf("missed = %d, want 0 (it did arrive)", st.MissedNew[cfm])
	}
}

// Cumulative counters survive Publish passes and are handed out by
// snapshot, not by reference.
func TestCumulativeSnapshot(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	*now = t0.Add(31 * time.Second)
	book.Publish()
	missed, _, _, _, launches := book.Cumulative()
	if missed[cfm] != 1 || launches != 1 {
		t.Errorf("cumulative missed=%v launches=%d", missed, launches)
	}
	missed[cfm] = 99 // mutate the snapshot
	missed2, _, _, _, _ := book.Cumulative()
	if missed2[cfm] != 1 {
		t.Error("Cumulative must return a copy")
	}
	_ = now
}

// A backfilled launch: confirmed by the getBlock backfill, so its gtAt is
// the backfill's wall clock, not the chain's. It counts for coverage and
// the miss rule, but carries no lag-vs-chain sample.
func TestBackfilledLaunch(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gtLaunch{mint: "mintB", backfilled: true, at: t0, gapFrom: t0.Add(-2 * time.Minute)})
	book.ObserveArrival(cfm, "mintB", t0.Add(2*time.Second), false)

	*now = t0.Add(10 * time.Second)
	st := book.Publish()
	if st.CoveragePct[cfm] != 100 {
		t.Errorf("backfilled launch must count for coverage, got %v", st.CoveragePct[cfm])
	}
	if len(st.LagVsChain[cfm]) != 0 {
		t.Errorf("backfilled launch must not produce a lag-vs-chain sample: %v", st.LagVsChain[cfm])
	}
	if st.MissedNew[cfm] != 0 {
		t.Errorf("backfilled launch miss = %d, want 0", st.MissedNew[cfm])
	}
}

// Downtime attribution for a backfilled launch spans the whole ground
// truth gap window the launch could have happened in, not just the
// backfill's wall clock: a feed that was down during the gap but up again
// by gtAt still misses, and the miss is attributed to the downtime.
func TestBackfilledDisconnectAttribution(t *testing.T) {
	book, now := newBook(t)
	gapFrom := t0.Add(-2 * time.Minute)
	book.ObserveGap(gapFrom, t0) // the gap the backfill just closed
	book.ObserveGT(gtLaunch{mint: "mintB", backfilled: true, at: t0, gapFrom: gapFrom})
	// shred was down during the gap but reconnected before gtAt.
	book.ObserveDisconnect(shred, t0.Add(-90*time.Second))
	book.ObserveReconnect(shred, t0.Add(-30*time.Second))

	*now = t0.Add(31 * time.Second)
	st := book.Publish()
	if st.MissedNew[shred] != 1 {
		t.Errorf("shred missed the unreported backfill: %d", st.MissedNew[shred])
	}
	if st.MissedDiscNew[shred] != 1 {
		t.Errorf("shred miss must be attributed to the gap window downtime: %d", st.MissedDiscNew[shred])
	}
	// cfm was up the whole time: its miss (it also did not report) is not
	// a disconnect miss.
	if st.MissedDiscNew[cfm] != 0 {
		t.Errorf("connected feed must not count disconnect misses: %d", st.MissedDiscNew[cfm])
	}
}

// A feed report that lands while a ground truth gap is open is held, not
// purged as unconfirmed. When the backfill later confirms the launch, the
// row returns: coverage counts the live report, no lag sample is produced
// (the confirmation time is not the chain time), and the feeds that never
// reported are still eligible for the ordinary miss rule.
func TestGapHoldAndLateConfirm(t *testing.T) {
	book, now := newBook(t)
	gapFrom := t0.Add(-time.Minute)
	book.ObserveGap(gapFrom, time.Time{}) // open window
	book.ObserveArrival(cfm, "mintA", t0, false)

	*now = t0.Add(10 * time.Minute) // far past the grace, gap still open
	st := book.Publish()
	if st.UnconfirmedNew[cfm] != 0 || st.UnverifiableNew[cfm] != 0 {
		t.Errorf("held row must not be purged while the gap is open: unc=%d unver=%d", st.UnconfirmedNew[cfm], st.UnverifiableNew[cfm])
	}
	if _, still := book.recs["mintA"]; !still {
		t.Fatal("held row left the book")
	}

	// Backfill catches up: the gap closes and the launch is confirmed.
	book.ObserveGapResolved(t0.Add(11 * time.Minute))
	book.ObserveGT(gtLaunch{mint: "mintA", backfilled: true, at: t0.Add(11 * time.Minute), gapFrom: gapFrom})

	*now = t0.Add(11*time.Minute + 10*time.Second)
	st = book.Publish()
	if st.CoveragePct[cfm] != 100 {
		t.Errorf("late confirmation must restore coverage, got %v", st.CoveragePct[cfm])
	}
	if len(st.LagVsChain[cfm]) != 0 {
		t.Errorf("backfilled confirmation must not produce a lag sample: %v", st.LagVsChain[cfm])
	}
	if st.MissedNew[cfm] != 0 {
		t.Errorf("held feed must not be missed: %d", st.MissedNew[cfm])
	}

	// The feeds that never reported mintA are still missed at the
	// deadline (gtAt + 30s), now that the launch is real.
	*now = t0.Add(12 * time.Minute)
	st = book.Publish()
	if st.MissedNew[shred] != 1 || st.MissedNew[pp] != 1 {
		t.Errorf("non-reporting feeds must miss the confirmed launch: shred=%d pp=%d", st.MissedNew[shred], st.MissedNew[pp])
	}
}

// A report held during a gap that never gets confirmed leaves the book as
// unverifiable, not unconfirmed: the feed did its job, the ground truth
// could not read the slot.
func TestUnverifiableNotUnconfirmed(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGap(t0, t0.Add(time.Minute)) // closed window: backfill ran, slot unreadable
	book.ObserveArrival(cfm, "mintA", t0.Add(30*time.Second), false)

	*now = t0.Add(7 * time.Minute) // past grace, gap closed well over gtGrace ago
	st := book.Publish()
	if st.UnverifiableNew[cfm] != 1 {
		t.Errorf("unverifiable = %d, want 1", st.UnverifiableNew[cfm])
	}
	if st.UnconfirmedNew[cfm] != 0 {
		t.Errorf("unconfirmed = %d, want 0 (the slot was unreadable)", st.UnconfirmedNew[cfm])
	}
}

// A ground truth confirmation that arrives after the book already purged
// the row as unconfirmed undoes the penalty: the unconfirmed count drops,
// gt_late picks up the correction, coverage returns, and no lag sample is
// produced because the confirmation time is not the chain time.
func TestGtLateDecrement(t *testing.T) {
	book, now := newBook(t)
	book.ObserveArrival(cfm, "mintA", t0, false)

	*now = t0.Add(6 * time.Minute) // past the grace: purged as unconfirmed
	st := book.Publish()
	if st.UnconfirmedNew[cfm] != 1 {
		t.Fatalf("unconfirmed = %d, want 1", st.UnconfirmedNew[cfm])
	}
	missed, _, _, unconfirmed, _ := book.Cumulative()
	if unconfirmed[cfm] != 1 {
		t.Fatalf("cumulative unconfirmed = %d, want 1", unconfirmed[cfm])
	}

	// The backfill confirms the launch seven minutes later.
	book.ObserveGT(gtLaunch{mint: "mintA", backfilled: true, at: t0.Add(7 * time.Minute)})

	*now = t0.Add(7*time.Minute + 10*time.Second)
	st = book.Publish()
	if st.GtLateNew[cfm] != 1 {
		t.Errorf("gt late = %d, want 1", st.GtLateNew[cfm])
	}
	_, _, _, unconfirmed, _ = book.Cumulative()
	if unconfirmed[cfm] != 0 {
		t.Errorf("cumulative unconfirmed = %d, want 0 (corrected by the late confirmation)", unconfirmed[cfm])
	}
	if st.CoveragePct[cfm] != 100 {
		t.Errorf("coverage must return after correction, got %v", st.CoveragePct[cfm])
	}
	if len(st.LagVsChain[cfm]) != 0 {
		t.Errorf("restored row must not produce a lag sample: %v", st.LagVsChain[cfm])
	}
	_ = missed
}

// First share is decided per launch: over two launches where each processed
// row wins one, both rows read 50%. A window-wide winner would give one row
// a single first and the other none.
func TestFirstSharePerLaunch(t *testing.T) {
	book, now := newBook(t)
	book.ObserveGT(gt("mintA", t0))
	book.ObserveGT(gt("mintB", t0))
	book.ObserveArrival(proc, "mintA", t0.Add(1*time.Second), false)
	book.ObserveArrival(pp, "mintA", t0.Add(2*time.Second), false)
	book.ObserveArrival(pp, "mintB", t0.Add(3*time.Second), false)
	book.ObserveArrival(proc, "mintB", t0.Add(4*time.Second), false)

	*now = t0.Add(10 * time.Second)
	st := book.Publish()
	if st.FirstSharePct[proc] != 50 || st.FirstSharePct[pp] != 50 {
		t.Errorf("first share wrong: proc=%v pp=%v, want 50 and 50", st.FirstSharePct[proc], st.FirstSharePct[pp])
	}
}

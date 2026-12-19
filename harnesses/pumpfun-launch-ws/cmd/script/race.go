package main

import (
	"sort"
	"sync"
	"time"
)

// feedKey identifies one measured feed: a provider at one commitment class.
// pumpdata.fun runs up to three rows (shred, confirmed, processed); every
// other feed runs one.
type feedKey struct {
	provider   string
	commitment string
}

func (k feedKey) String() string { return k.provider + "/" + k.commitment }

// feedReport is one feed's delivery of one launch.
type feedReport struct {
	mint     string
	at       time.Time
	replayed bool // delivered by a reconnect replay, not live
}

// gtLaunch is one ground truth launch observation. Live observations come
// from the Yellowstone stream (or the logsSubscribe fallback) as the chain
// processes them; backfilled observations come from the getBlock backfill
// and carry the wall clock at emission, not the chain time of the launch.
type gtLaunch struct {
	mint       string
	signature  string
	slot       uint64
	backfilled bool
	at         time.Time
	// gapFrom is the wall clock when the ground truth gap containing this
	// launch's slot opened. Zero when no gap was open. It lets the race
	// book attribute a feed's downtime to the window the launch actually
	// happened in, not the window the backfill happened to run in.
	gapFrom time.Time
}

// interval is a disconnect or ground truth gap window. To being the zero
// time means "still open".
type interval struct {
	from time.Time
	to   time.Time
}

func (iv interval) covers(t time.Time) bool {
	if t.Before(iv.from) {
		return false
	}
	return iv.to.IsZero() || !t.After(iv.to)
}

// overlaps reports whether [from, to] intersects the window. An open window
// (zero to) intersects everything at or after its from.
func (iv interval) overlaps(from, to time.Time) bool {
	if iv.to.IsZero() {
		return !to.Before(iv.from)
	}
	return !iv.from.After(to) && !from.After(iv.to)
}

// launchRec is the race book's row for one mint. gtAt stays zero until the
// ground truth confirms the launch; feeds can report long before that (the
// shred class reports before the transaction is even processed).
type launchRec struct {
	mint       string
	gtAt       time.Time
	backfilled bool // confirmed by the block backfill, not the live stream
	gapFrom    time.Time
	held       bool // an arrival landed while a ground truth gap was open
	noLag      bool // suppress latency samples (rec restored by a late GT confirmation)
	arrivals   map[feedKey]feedReport
	miss       map[feedKey]bool // miss already counted for this feed
	excl       map[feedKey]bool // exclusion already counted for this feed
	obs        map[feedKey]bool // latency already observed for this feed
	noMiss     map[feedKey]bool // feed already resolved by a tombstone correction
	recov      map[feedKey]bool // recovery already counted for this feed
}

func newLaunchRec(mint string) *launchRec {
	return &launchRec{
		mint:     mint,
		arrivals: map[feedKey]feedReport{},
		miss:     map[feedKey]bool{},
		excl:     map[feedKey]bool{},
		obs:      map[feedKey]bool{},
		noMiss:   map[feedKey]bool{},
		recov:    map[feedKey]bool{},
	}
}

// earliestArrival is the clock the ground truth grace runs on: the first
// report from any feed, replayed or not.
func earliestArrival(rec *launchRec) time.Time {
	var t time.Time
	for _, rep := range rec.arrivals {
		if t.IsZero() || rep.at.Before(t) {
			t = rep.at
		}
	}
	return t
}

// tombstone remembers a launch the feeds reported but the ground truth had
// not confirmed when the row left the book. A late backfill confirmation
// finds it here and undoes the penalty it wrongly collected.
//
// shortcut: bounded FIFO (tombstoneCap), so a confirmation that arrives
// after the mint was evicted is scored as a fresh launch and the earlier
// miss is not undone; a day of launches is far below the cap, so the
// window only matters during a multi-hour ground truth outage.
type tombstone struct {
	arrivals    map[feedKey]feedReport
	countedMiss map[feedKey]bool
	countedUnc  map[feedKey]bool // feeds credited with an unconfirmed/unverifiable report
	recov       map[feedKey]bool // recoveries already counted, so a restore cannot re-count them
	held        bool             // the unconfirmed count was an unverifiable one
}

const tombstoneCap = 16384

// ScoreStats is one Publish pass.
type ScoreStats struct {
	// Per feed, for feeds in the cohort.
	CoveragePct     map[feedKey]float64   // rolling window: live-reported / confirmed launches
	FirstSharePct   map[feedKey]float64   // rolling window: launches won first within the feed's commitment class / live-reported
	LagVsFirst      map[feedKey][]float64 // ms behind the first live report of the same commitment class, floored at 0
	LagVsChain      map[feedKey][]float64
	MissedNew       map[feedKey]int
	ExcludedNew     map[feedKey]int
	MissedDiscNew   map[feedKey]int
	UnconfirmedNew  map[feedKey]int // feed reported a mint the chain never confirmed
	UnverifiableNew map[feedKey]int // ...and the ground truth could not read the slot at all
	RecoveredNew    map[feedKey]int // replayed (catch-up) report for a mint the feed had not reported live
	GtLateNew       map[feedKey]int // ground truth confirmed a launch after the book had already penalized the feed
	LaunchesTotal   int             // cumulative chain-confirmed launches seen
}

// RaceBook scores every launch against every feed on one clock. It is the
// only place feed data is combined; the adapters never talk to each other.
type RaceBook struct {
	mu         sync.Mutex
	now        func() time.Time
	retention  time.Duration // rolling scored window (24h)
	missWindow time.Duration // miss rule horizon (30s)
	gtGrace    time.Duration // how long a feed-reported mint waits for ground truth (5m)
	cohort     []feedKey
	down       map[feedKey][]interval

	// uncertain are wall clock windows in which the ground truth could not
	// read the chain (unreadable slots, or a backfill budget exhausted).
	// Feed reports that arrive inside one are held instead of being
	// purged as unconfirmed: the launch may well be real and simply not
	// verified yet.
	uncertain        []interval
	openUncertain    bool
	lastUncertainEnd time.Time

	recs map[string]*launchRec // mint -> rec

	// tombs remembers purged launches for late confirmations. tombOrder
	// is the FIFO eviction order.
	tombs     map[string]*tombstone
	tombOrder []string

	// pending deltas accumulated outside Publish and drained by it
	pendRecovered map[feedKey]int
	pendGtLate    map[feedKey]int

	// cumulative, handed to the metrics layer
	cumMissed       map[feedKey]int
	cumExcluded     map[feedKey]int
	cumMissedDisc   map[feedKey]int
	cumUnconfirmed  map[feedKey]int
	cumUnverifiable map[feedKey]int
	cumRecovered    map[feedKey]int
	cumGtLate       map[feedKey]int
	cumLaunches     int
}

func NewRaceBook(cohort []feedKey, now func() time.Time) *RaceBook {
	return &RaceBook{
		now:             now,
		retention:       24 * time.Hour,
		missWindow:      30 * time.Second,
		gtGrace:         5 * time.Minute,
		cohort:          cohort,
		down:            map[feedKey][]interval{},
		uncertain:       []interval{},
		recs:            map[string]*launchRec{},
		tombs:           map[string]*tombstone{},
		pendRecovered:   map[feedKey]int{},
		pendGtLate:      map[feedKey]int{},
		cumMissed:       map[feedKey]int{},
		cumExcluded:     map[feedKey]int{},
		cumMissedDisc:   map[feedKey]int{},
		cumUnconfirmed:  map[feedKey]int{},
		cumUnverifiable: map[feedKey]int{},
		cumRecovered:    map[feedKey]int{},
		cumGtLate:       map[feedKey]int{},
	}
}

// ObserveGT records one chain-confirmed launch. Feeds that already reported
// the mint keep their arrival times; the ground truth only ever joins a race
// that is already running, it never starts one. A confirmation that arrives
// after the row left the book (the ground truth confirmed late) finds the
// tombstone and undoes the penalty the feeds collected in the meantime.
func (b *RaceBook) ObserveGT(l gtLaunch) {
	b.mu.Lock()
	defer b.mu.Unlock()
	rec, ok := b.recs[l.mint]
	if !ok {
		if tomb, has := b.tombs[l.mint]; has {
			rec = b.resolveTomb(l.mint, tomb)
		} else {
			rec = newLaunchRec(l.mint)
		}
		b.recs[l.mint] = rec
	}
	if rec.gtAt.IsZero() {
		rec.gtAt = l.at
		rec.backfilled = l.backfilled
		rec.gapFrom = l.gapFrom
		b.cumLaunches++
	}
}

// resolveTomb restores a purged row and corrects the penalties collected
// while the ground truth was silent. The restored row suppresses latency
// samples (its gtAt is the late confirmation time, not the chain time) but
// still counts for coverage, and feeds that never reported are still
// eligible for the ordinary miss rule.
func (b *RaceBook) resolveTomb(mint string, tomb *tombstone) *launchRec {
	delete(b.tombs, mint)
	for i, m := range b.tombOrder {
		if m == mint {
			b.tombOrder = append(b.tombOrder[:i], b.tombOrder[i+1:]...)
			break
		}
	}
	rec := newLaunchRec(mint)
	rec.arrivals = tomb.arrivals
	rec.noLag = true
	if tomb.recov != nil {
		rec.recov = tomb.recov
	}
	for k := range tomb.countedMiss {
		// The published missed counter never decreases (Prometheus
		// counters are monotonic): the correction surfaces as
		// gt_late_total, and missed_total minus gt_late_total is the
		// corrected count.
		b.cumMissed[k]--
		b.pendGtLate[k]++
		rec.noMiss[k] = true
	}
	for k := range tomb.countedUnc {
		if tomb.held {
			b.cumUnverifiable[k]--
		} else {
			b.cumUnconfirmed[k]--
		}
		b.pendGtLate[k]++
	}
	return rec
}

// ObserveArrival records one feed's report of one mint. The earliest live
// report per feed is kept; a live report always beats a replayed one.
func (b *RaceBook) ObserveArrival(k feedKey, mint string, at time.Time, replayed bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	rec, ok := b.recs[mint]
	if !ok {
		rec = newLaunchRec(mint)
		b.recs[mint] = rec
	}
	prev, seen := rec.arrivals[k]
	if !seen || (!replayed && prev.replayed) || (replayed == prev.replayed && at.Before(prev.at)) {
		rec.arrivals[k] = feedReport{mint: mint, at: at, replayed: replayed}
	}
	if replayed {
		// A replay only recovers a feed that had not reported the mint
		// live at that point, and only once per (mint, feed): a second
		// catch-up delivery of the same launch is not a second recovery.
		// It never counts for coverage.
		if prev, seen := rec.arrivals[k]; (!seen || prev.replayed) && !rec.recov[k] {
			rec.recov[k] = true
			b.cumRecovered[k]++
			b.pendRecovered[k]++
		}
	}
	if b.inUncertain(at) {
		rec.held = true
	}
}

// ObserveGap records a wall clock window in which the ground truth could
// not verify launches (unreadable slots, or a backfill budget exhausted).
// To being zero means the window is still open.
func (b *RaceBook) ObserveGap(from, to time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.uncertain = append(b.uncertain, interval{from: from, to: to})
	if to.IsZero() {
		b.openUncertain = true
	} else if to.After(b.lastUncertainEnd) {
		b.lastUncertainEnd = to
	}
}

// ObserveGapResolved closes the most recent open gap window: the backfill
// caught up and the ground truth can verify again.
func (b *RaceBook) ObserveGapResolved(at time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for i := len(b.uncertain) - 1; i >= 0; i-- {
		if b.uncertain[i].to.IsZero() {
			b.uncertain[i].to = at
			if at.After(b.lastUncertainEnd) {
				b.lastUncertainEnd = at
			}
			break
		}
	}
	b.openUncertain = false
	for _, iv := range b.uncertain {
		if iv.to.IsZero() {
			b.openUncertain = true
			break
		}
	}
}

// inUncertain reports whether t falls inside a ground truth gap window.
func (b *RaceBook) inUncertain(t time.Time) bool {
	for _, iv := range b.uncertain {
		if iv.covers(t) {
			return true
		}
	}
	return false
}

// gapPending reports whether a held row should keep waiting: a gap window
// is still open, or one closed recently enough that the backfill may still
// confirm the launch.
func (b *RaceBook) gapPending() bool {
	if b.openUncertain {
		return true
	}
	return !b.lastUncertainEnd.IsZero() && b.now().Sub(b.lastUncertainEnd) < b.gtGrace
}

// ObserveDisconnect records a disconnect window for a feed. to == zero means
// the feed is still down; the next ObserveReconnect closes it.
func (b *RaceBook) ObserveDisconnect(k feedKey, from time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.down[k] = append(b.down[k], interval{from: from})
}

// ObserveReconnect closes the open disconnect window for a feed, if any.
func (b *RaceBook) ObserveReconnect(k feedKey, at time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	ivs := b.down[k]
	if n := len(ivs); n > 0 && ivs[n-1].to.IsZero() {
		ivs[n-1].to = at
	}
}

func (b *RaceBook) wasDownAt(k feedKey, t time.Time) bool {
	for _, iv := range b.down[k] {
		if iv.covers(t) {
			return true
		}
	}
	return false
}

// wasDownBetween reports whether the feed was down at any point inside
// [from, to]. Used for backfilled launches, whose gtAt is the backfill's
// wall clock rather than the launch's.
func (b *RaceBook) wasDownBetween(k feedKey, from, to time.Time) bool {
	for _, iv := range b.down[k] {
		if iv.overlaps(from, to) {
			return true
		}
	}
	return false
}

// feedDownFor attributes a no-report feed's miss to downtime. For backfilled
// launches the launch may have happened anywhere inside the ground truth gap
// that preceded the backfill, so the whole gap window counts.
func (b *RaceBook) feedDownFor(k feedKey, rec *launchRec) bool {
	if rec.backfilled && !rec.gapFrom.IsZero() {
		return b.wasDownBetween(k, rec.gapFrom, rec.gtAt)
	}
	return b.wasDownAt(k, rec.gtAt)
}

// addTomb stores a purged row for a possible late confirmation.
func (b *RaceBook) addTomb(rec *launchRec, countedUnc map[feedKey]bool, held bool) {
	tomb := &tombstone{arrivals: rec.arrivals, countedUnc: countedUnc, held: held}
	if len(rec.miss) > 0 {
		tomb.countedMiss = map[feedKey]bool{}
		for k := range rec.miss {
			tomb.countedMiss[k] = true
		}
	}
	if len(rec.recov) > 0 {
		tomb.recov = map[feedKey]bool{}
		for k, v := range rec.recov {
			tomb.recov[k] = v
		}
	}
	b.tombs[rec.mint] = tomb
	b.tombOrder = append(b.tombOrder, rec.mint)
	if len(b.tombOrder) > tombstoneCap {
		evict := b.tombOrder[0]
		b.tombOrder = b.tombOrder[1:]
		delete(b.tombs, evict)
	}
}

// Publish scores every launch whose miss window has closed, garbage-collects
// the window, and returns the current rolling stats plus the deltas to add
// to the cumulative counters. Called on a ticker by main.
func (b *RaceBook) Publish() ScoreStats {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()

	// Prune disconnect windows older than the retention window so the
	// scan stays bounded on reconnect-heavy days.
	for k, ivs := range b.down {
		kept := ivs[:0]
		for _, iv := range ivs {
			if iv.to.IsZero() || now.Sub(iv.to) <= b.retention {
				kept = append(kept, iv)
			}
		}
		if len(kept) == 0 {
			delete(b.down, k)
		} else {
			b.down[k] = kept
		}
	}
	// Prune ground truth gap windows the same way.
	kept := b.uncertain[:0]
	for _, iv := range b.uncertain {
		if iv.to.IsZero() || now.Sub(iv.to) <= b.retention {
			kept = append(kept, iv)
		}
	}
	b.uncertain = kept
	b.openUncertain = false
	b.lastUncertainEnd = time.Time{}
	for _, iv := range b.uncertain {
		if iv.to.IsZero() {
			b.openUncertain = true
		} else if iv.to.After(b.lastUncertainEnd) {
			b.lastUncertainEnd = iv.to
		}
	}

	st := ScoreStats{
		CoveragePct:     map[feedKey]float64{},
		FirstSharePct:   map[feedKey]float64{},
		LagVsFirst:      map[feedKey][]float64{},
		LagVsChain:      map[feedKey][]float64{},
		MissedNew:       map[feedKey]int{},
		ExcludedNew:     map[feedKey]int{},
		MissedDiscNew:   map[feedKey]int{},
		UnconfirmedNew:  map[feedKey]int{},
		UnverifiableNew: map[feedKey]int{},
		RecoveredNew:    map[feedKey]int{},
		GtLateNew:       map[feedKey]int{},
	}
	for k, n := range b.pendRecovered {
		st.RecoveredNew[k] = n
	}
	for k, n := range b.pendGtLate {
		st.GtLateNew[k] = n
	}
	b.pendRecovered = map[feedKey]int{}
	b.pendGtLate = map[feedKey]int{}

	for mint, rec := range b.recs {
		// Ground truth grace: a mint the feeds reported but the chain has
		// not confirmed leaves the book once the grace expires. Rows held
		// during a ground truth gap keep waiting while the gap is open or
		// recently closed: the launch may be real and simply unverified.
		if rec.gtAt.IsZero() {
			// Absolute cap: a row held past the retention window will never
			// be confirmed (the backfill cannot reach that far), so it
			// leaves the book even while the gap is still open.
			age := now.Sub(earliestArrival(rec))
			if rec.held && age <= b.retention && b.gapPending() {
				continue
			}
			if age > b.gtGrace {
				countedUnc := map[feedKey]bool{}
				for k := range rec.arrivals {
					if rec.held {
						// The reports could not be verified because the
						// ground truth could not read the slot: that is an
						// unverifiable report, not an unconfirmed one.
						b.cumUnverifiable[k]++
						st.UnverifiableNew[k]++
					} else {
						b.cumUnconfirmed[k]++
						st.UnconfirmedNew[k]++
					}
					countedUnc[k] = true
				}
				b.addTomb(rec, countedUnc, rec.held)
				delete(b.recs, mint)
			}
			continue
		}

		// Score the miss rule once, when the window closes. The deadline
		// runs from the ground truth receipt alone: the feeds do not get
		// to move the chain's clock.
		deadline := rec.gtAt.Add(b.missWindow)
		if !now.Before(deadline) {
			for _, k := range b.cohort {
				if rec.miss[k] || rec.excl[k] || rec.noMiss[k] {
					continue
				}
				rep, arrived := rec.arrivals[k]
				switch {
				case !arrived:
					rec.miss[k] = true
					b.cumMissed[k]++
					st.MissedNew[k]++
					if b.feedDownFor(k, rec) {
						b.cumMissedDisc[k]++
						st.MissedDiscNew[k]++
					}
				case rep.replayed || b.wasDownAt(k, rec.gtAt):
					// Catch-up delivery, or a launch that became
					// reportable while the feed was down: excluded from
					// latency, still counted for coverage.
					rec.excl[k] = true
					b.cumExcluded[k]++
					st.ExcludedNew[k]++
				case rep.at.After(deadline):
					// Arrived, but only after the window closed: a miss
					// for the race, still a coverage hit.
					rec.miss[k] = true
					b.cumMissed[k]++
					st.MissedNew[k]++
				}
			}
		}

		// Latency observations for clean arrivals: live, feed up when the
		// launch was confirmed, inside the miss window, and on a launch
		// the ground truth saw live. Backfilled launches carry the
		// backfill's wall clock, held and restored rows carry a late
		// confirmation time: none of those are chain times, so none of
		// them produce a lag sample.
		if !rec.backfilled && !rec.held && !rec.noLag {
			// Lag-vs-first is measured inside the feed's commitment class:
			// the first live report of that class is the reference, so a
			// shred row is never charged against the confirmed rows it
			// structurally beats. A replay never wins first.
			firstByClass := map[string]time.Time{}
			for k, rep := range rec.arrivals {
				if rep.replayed {
					continue
				}
				if t, ok := firstByClass[k.commitment]; !ok || rep.at.Before(t) {
					firstByClass[k.commitment] = rep.at
				}
			}
			for k, rep := range rec.arrivals {
				if rep.replayed || rec.obs[k] || b.wasDownAt(k, rec.gtAt) || rep.at.After(deadline) {
					continue
				}
				rec.obs[k] = true
				// Every live arrival's class has a reference: the report
				// itself just set it if nothing earlier did.
				lag := rep.at.Sub(firstByClass[k.commitment]).Milliseconds()
				if lag < 0 {
					lag = 0 // the class winner reads 0 by construction
				}
				st.LagVsFirst[k] = append(st.LagVsFirst[k], float64(lag))
				lagChain := rep.at.Sub(rec.gtAt).Milliseconds() // signed: shred reads negative
				st.LagVsChain[k] = append(st.LagVsChain[k], float64(lagChain))
			}
		}

		// Garbage collect. shortcut: a pumpdata replay reaches back at most
		// 24h, so retention == replay horizon; later arrivals are dropped.
		if now.Sub(rec.gtAt) > b.retention {
			b.addTomb(rec, nil, false)
			delete(b.recs, mint)
		}
	}

	// Rolling window stats over what is left. Coverage is set membership:
	// a launch counts for a feed if the feed reported it live (a replay
	// recovers, it does not cover). Backfilled launches are in the
	// denominator like any other.
	liveReported := map[feedKey]int{}
	firsts := map[feedKey]int{}
	// First share is decided within each commitment class: the first live
	// report of a class wins that class's share, ties go to the
	// lexicographically smaller feed key. A shred row leading every class
	// by construction must not take the share from the rows it races.
	for _, rec := range b.recs {
		if rec.gtAt.IsZero() {
			continue // unconfirmed mints are not launches
		}
		firstAt := map[string]time.Time{}
		firstKey := map[string]feedKey{}
		for k, rep := range rec.arrivals {
			if rep.replayed {
				continue
			}
			liveReported[k]++
			if t, ok := firstAt[k.commitment]; !ok || rep.at.Before(t) ||
				(rep.at.Equal(t) && k.String() < firstKey[k.commitment].String()) {
				firstAt[k.commitment] = rep.at
				firstKey[k.commitment] = k
			}
		}
		for _, k := range firstKey {
			firsts[k]++
		}
	}
	gt := gtCount(b.recs)
	for _, k := range b.cohort {
		if gt > 0 {
			st.CoveragePct[k] = 100 * float64(liveReported[k]) / float64(gt)
		}
		if liveReported[k] > 0 {
			st.FirstSharePct[k] = 100 * float64(firsts[k]) / float64(liveReported[k])
		}
	}
	st.LaunchesTotal = b.cumLaunches
	return st
}

func gtCount(recs map[string]*launchRec) int {
	n := 0
	for _, rec := range recs {
		if !rec.gtAt.IsZero() {
			n++
		}
	}
	return n
}

// Cumulative snapshot for the metrics layer.
func (b *RaceBook) Cumulative() (missed, excluded, missedDisc, unconfirmed map[feedKey]int, launches int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	cp := func(m map[feedKey]int) map[feedKey]int {
		out := make(map[feedKey]int, len(m))
		for k, v := range m {
			out[k] = v
		}
		return out
	}
	return cp(b.cumMissed), cp(b.cumExcluded), cp(b.cumMissedDisc), cp(b.cumUnconfirmed), b.cumLaunches
}

// SortedCohort is the cohort in a stable order, for deterministic metric
// registration.
func (b *RaceBook) SortedCohort() []feedKey {
	out := append([]feedKey(nil), b.cohort...)
	sort.Slice(out, func(i, j int) bool { return out[i].String() < out[j].String() })
	return out
}

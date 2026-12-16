package main

import (
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// Per-transaction race between every feed that reports a trade.
//
// The question integrators actually ask is "which feed gives me the trade
// first, and by how much". The deferred matcher (pending_match.go) already
// buffers every emission by transaction hash; this file adds the race on
// top: for each (chain, region, hash) it keeps the arrival time of every
// provider plus our own node reference, closes the race raceWindow after
// the first arrival, and publishes
//
//   - head_lag_first_total{aggregator,chain,region}: how often each feed
//     reported the trade before every other feed. Exactly one feed wins
//     each race, the earliest arrival, so the shares add up to 100. A
//     5 ms tie window used to award both feeds, and on Solana Singapore
//     a third of the races were such ties, which published shares
//     summing to 135 %. The node reference is scored
//     apart (aggregator="reference": trades where it beat every feed) and
//     is not a competitor in the share.
//   - head_lag_races_total{chain,region}: races closed.
//   - head_lag_first_share_pct{aggregator,chain,region}: the share over a
//     rolling 24 h, computed in-process so the bench can read it as a
//     plain gauge.
//
// On raceChains the headline head_lag_seconds becomes the lag behind the
// first observation of the trade instead of the lag behind the provider's
// own timestamp. Solana is the first such chain: there is no on-chain
// timestamp with sub-second precision, so Mobula's `date` (its ingestion
// time, ~100 ms constant) and Serialized's `at` (blockTime, whole
// seconds, +0.5 s on average) compared conventions rather than delivery;
// measured against a common clock the two feeds are 10-30 ms apart. No
// public or keyed RPC WebSocket precedes their geysers (Helius: ~110 ms
// behind on every trade; Alchemy: level on half the trades, 3.5 s late or
// absent on the other half; mainnet-beta: ~110 ms behind), so an absolute
// clock is not available without a geyser-grade feed. The reference still
// runs in the race: it validates that the hash exists on chain, and it
// bounds the field whenever a feed is slower than a plain node.
//
// Feeds that arrive after the race closed (GeckoTerminal polls, 15-100 s
// later) still get their lag against the recorded first arrival: closed
// races are kept raceRetention.

const (
	raceWindow = 3 * time.Second
	// raceTie: how far ahead of every feed our node must be to count as
	// first on its own. The feed share has no tie window.
	raceTie       = 5 * time.Millisecond
	raceRetention = 10 * time.Minute
	// offPoolRetention: an off-pool void only has to outlive the token-scoped
	// feeds' stragglers (OKX and Birdeye land within ~1 s), so a straggler
	// does not reopen it. Holding the ~4,800 a minute OKX and Birdeye produce
	// on Solana for raceRetention kept ~52,000 entries per region against
	// raceMaxOpen: the book sat full, observe dropped every new hash, pool
	// trades included, and races were only scored in bursts as old voids
	// expired (2026-10-23, ~70% of pool trades never raced).
	offPoolRetention = 30 * time.Second
	raceShareSpan    = 24 * time.Hour
	raceMaxOpen      = 50000
	raceMaxReports   = 64
)

// Chains whose headline is the lag behind the first feed to report, not
// behind our node. Solana has always been here because no RPC WebSocket
// we tested is fast enough to be a ruler. BNB joined on 2026-11-01 for
// the measured reason above referenceChains; Robinhood joined the same
// day because it was in NEITHER map, so each provider was being scored
// against its own block timestamp while the methodology claimed archive
// nodes (67,956 unmatched reference lookups, zero matched).
//
// raceLagSeconds floors at 1 ms rather than discarding, so a feed that
// beats the ruler keeps its sample. That asymmetry with the reference
// path is what produced the bias.
var raceChains = map[string]bool{"solana": true, "bnb": true, "robinhood": true}

type raceObs struct {
	aggregator string
	at         time.Time
	lagBlocks  int64
}

type raceEntry struct {
	chain, region string
	opened        time.Time // first arrival, wall clock of this probe
	t0            time.Time // earliest observation, reference included once closed
	obs           []raceObs
	reports       []reportObs
	closed        bool
	scored        bool      // closed as a race between at least two feeds
	firstFeedAt   time.Time // earliest feed arrival, our node excluded
	void          bool      // closed with a single participant: nothing recorded
	offPool       bool      // void because the bench pool never saw the trade
	closedAt      time.Time
}

type raceResult struct {
	at      time.Time
	winners []string
}

type raceBook struct {
	mu       sync.Mutex
	entries  map[string]*raceEntry // "chain|region|hash"
	raw      *shareLedger
	complete *shareLedger
	audit    *makerAuditor
}

// shareLedger holds the rolling window of closed races per (chain, region)
// and every feed that took part, so a feed that never wins is still
// published at 0 %.
type shareLedger struct {
	history      map[string][]raceResult
	participants map[string]map[string]bool
}

func newShareLedger() *shareLedger {
	return &shareLedger{
		history:      map[string][]raceResult{},
		participants: map[string]map[string]bool{},
	}
}

func newRaceBook(audit *makerAuditor) *raceBook {
	return &raceBook{
		entries:  map[string]*raceEntry{},
		raw:      newShareLedger(),
		complete: newShareLedger(),
		audit:    audit,
	}
}

var race = newRaceBook(newMakerAuditor(rpcSigner(directHTTPClient)))

func (l *shareLedger) note(pk, aggregator string) {
	if l.participants[pk] == nil {
		l.participants[pk] = map[string]bool{}
	}
	l.participants[pk][aggregator] = true
}

func (l *shareLedger) add(pk string, r raceResult) map[string]float64 {
	l.history[pk] = append(l.history[pk], r)
	return l.shares(pk, r.at)
}

func (l *shareLedger) shares(pk string, now time.Time) map[string]float64 {
	hist := l.history[pk]
	cut := now.Add(-raceShareSpan)
	i := 0
	for i < len(hist) && hist[i].at.Before(cut) {
		i++
	}
	hist = hist[i:]
	l.history[pk] = hist
	if len(hist) == 0 {
		return nil
	}
	wins := map[string]int{}
	for _, h := range hist {
		for _, w := range h.winners {
			wins[w]++
		}
	}
	shares := make(map[string]float64, len(l.participants[pk]))
	for a := range l.participants[pk] {
		shares[a] = float64(wins[a]) / float64(len(hist)) * 100
	}
	return shares
}

func publishShares(g *prometheus.GaugeVec, chain, region string, shares map[string]float64) {
	names := make([]string, 0, len(shares))
	for a := range shares {
		names = append(names, a)
	}
	sort.Strings(names)
	for _, a := range names {
		g.WithLabelValues(a, chain, region).Set(shares[a])
	}
}

func unpublishShares(g *prometheus.GaugeVec, chain, region string, participants map[string]bool) {
	for a := range participants {
		g.DeleteLabelValues(a, chain, region)
	}
}

const firstFeedLag = time.Millisecond

func raceLagSeconds(d time.Duration) float64 {
	return math.Max(d.Seconds(), firstFeedLag.Seconds())
}

func pairKey(chain, region string) string {
	return chain + "|" + region
}

func raceKey(chain, region, hash string) string {
	return chain + "|" + region + "|" + hash
}

// observe records a provider arrival. Called from emitHeadLag for every
// chain; the headline substitution only applies to raceChains.
func (b *raceBook) observe(aggregator, chain, region, hash string, at time.Time, lagBlocks int64) {
	if hash == "" {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	e := b.openLocked(chain, region, hash, at)
	if e == nil {
		RecordRaceVoided(chain, "book_full")
		return
	}
	if e.closed {
		if e.void {
			return // single-feed race: no ruler to measure against
		}
		for _, o := range e.obs {
			if o.aggregator == aggregator {
				return // re-delivery after close: already scored, not late
			}
		}
		// Late arrival: it lost, and its lag is against the recorded first.
		// Kept in obs so a second late delivery is not measured twice.
		e.obs = append(e.obs, raceObs{aggregator: aggregator, at: at, lagBlocks: lagBlocks})
		b.note(chain, region, aggregator)
		if e.scored {
			RecordBehindFirst(aggregator, chain, region, at.Sub(e.firstFeedAt))
		}
		if raceChains[chain] {
			RecordHeadLag(aggregator, chain, lagBlocks, raceLagSeconds(at.Sub(e.t0)), region, hash)
		}
		return
	}
	for _, o := range e.obs {
		if o.aggregator == aggregator {
			return // duplicate delivery (reconnect replay): keep the first
		}
	}
	e.obs = append(e.obs, raceObs{aggregator: aggregator, at: at, lagBlocks: lagBlocks})
	if e.t0.IsZero() || at.Before(e.t0) {
		e.t0 = at
	}
}

func (b *raceBook) openLocked(chain, region, hash string, at time.Time) *raceEntry {
	k := raceKey(chain, region, hash)
	if e, ok := b.entries[k]; ok {
		return e
	}
	if len(b.entries) >= raceMaxOpen {
		return nil
	}
	e := &raceEntry{chain: chain, region: region, opened: at}
	b.entries[k] = e
	return e
}

func (b *raceBook) report(aggregator, chain, region, hash string, at time.Time, r tradeReport) {
	if hash == "" {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	e := b.openLocked(chain, region, hash, at)
	if e == nil || e.closed || len(e.reports) >= raceMaxReports {
		return
	}
	e.reports = append(e.reports, reportObs{aggregator: aggregator, at: at, report: r})
}

func (b *raceBook) note(chain, region, aggregator string) {
	b.raw.note(pairKey(chain, region), aggregator)
}

// resolve closes races older than raceWindow and expires closed ones past
// raceRetention. Called from the pending resolver tick.
func (b *raceBook) resolve(now time.Time) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for k, e := range b.entries {
		if e.closed {
			keep := raceRetention
			if e.offPool {
				keep = offPoolRetention
			}
			if now.Sub(e.closedAt) > keep {
				delete(b.entries, k)
			}
			continue
		}
		if now.Sub(e.opened) < raceWindow {
			continue
		}
		b.closeLocked(e, k)
	}
	b.expireCompleteShares(now)
}

func (b *raceBook) expireCompleteShares(now time.Time) {
	cut := now.Add(-raceShareSpan)
	for pk, hist := range b.complete.history {
		if len(hist) > 0 && hist[0].at.Before(cut) {
			chain, region, _ := strings.Cut(pk, "|")
			b.republishComplete(chain, region, now)
		}
	}
}

func (b *raceBook) republishComplete(chain, region string, now time.Time) {
	pk := pairKey(chain, region)
	if shares := b.complete.shares(pk, now); shares != nil {
		publishShares(headLagCompleteFirstShare, chain, region, shares)
		return
	}
	unpublishShares(headLagCompleteFirstShare, chain, region, b.complete.participants[pk])
}

func (b *raceBook) closeLocked(e *raceEntry, k string) {
	hash := k[len(e.chain)+len(e.region)+2:]
	// A trade outside the bench pool is not this bench's race.
	//
	// OKX and Birdeye are subscribed per token, so they see every pool on it
	// while the other four see only ours. Scoring what they both happened to
	// report made the book a duel between those two on the whole token: 77,776
	// races an hour on Solana against ~1,200 pool trades, 75,151 firsts to OKX
	// on 1,210 pool trades of its own, and Mobula publishing 0.08% while it
	// was first on 78% of what it actually reported.
	//
	// Checked against poolTrades, not `reference`: on Base the reference is the
	// chain-wide flashblock stream and matches every transaction, so it cannot
	// answer this. The pool subscription lands within ~130 ms of the fastest
	// feed on Solana, comfortably inside raceWindow, so a genuine pool trade is
	// present by the time its race closes.
	if benchPoolScoped(e.chain) && !poolTrades.has(e.chain, hash) {
		e.closed = true
		e.void = true
		e.offPool = true
		e.closedAt = time.Now()
		RecordRaceVoided(e.chain, "off_pool")
		return
	}
	// Our own node takes part when it saw the trade. It also validates
	// that the hash is real; a race nobody but a single provider saw is
	// still closed, but carries no reference lag.
	if refAt, ok := reference.lookup(e.chain, hash); ok {
		if e.t0.IsZero() || refAt.Before(e.t0) {
			e.t0 = refAt
		}
		e.obs = append(e.obs, raceObs{aggregator: "reference", at: refAt})
	}
	// A race needs two participants to say anything about order. A trade
	// only one feed reported (GeckoTerminal lists pool trades the push
	// feeds filter out, and our node can miss one) would otherwise hand
	// that feed a "first" and a zero lag it did not earn.
	if len(e.obs) < 2 {
		e.closed = true
		e.void = true
		e.closedAt = time.Now()
		RecordRaceVoided(e.chain, "single_participant")
		return
	}
	providers := 0
	for _, o := range e.obs {
		if o.aggregator != "reference" {
			providers++
		}
	}
	// The share is a race between feeds: the earliest PROVIDER arrival is
	// the line, and only the provider that set it is first. Our
	// node still sets t0 for the lag figures and is counted on its own
	// (head_lag_first_total{aggregator="reference"}) when it beat every
	// feed, but it is not a competitor in the share: on Base and BNB the
	// flashblock / node reference precedes every feed on nearly every
	// trade, and a share where the reference took 95 % told readers
	// nothing about the feeds they choose between.
	// Strictly earlier wins; on an identical timestamp the feed observed
	// first under the lock keeps it, so there is always one winner.
	providerT0 := time.Time{}
	winner := ""
	for _, o := range e.obs {
		if o.aggregator == "reference" {
			continue
		}
		if providerT0.IsZero() || o.at.Before(providerT0) {
			providerT0 = o.at
			winner = o.aggregator
		}
	}
	winners := []string{}
	referenceFirst := false
	for _, o := range e.obs {
		delta := o.at.Sub(e.t0)
		if o.aggregator == "reference" {
			if !providerT0.IsZero() && providerT0.Sub(o.at) > raceTie {
				referenceFirst = true
			}
			continue
		}
		b.note(e.chain, e.region, o.aggregator)
		if o.aggregator == winner {
			winners = append(winners, o.aggregator)
		}
		if raceChains[e.chain] {
			RecordHeadLag(o.aggregator, e.chain, o.lagBlocks, raceLagSeconds(delta), e.region, hash)
		}
	}
	e.closed = true
	e.closedAt = time.Now()
	if providers < 2 {
		// One feed against our node only: lags are recorded above, but
		// there was no race between feeds to score.
		RecordRaceVoided(e.chain, "single_participant")
		return
	}
	headLagRaces.WithLabelValues(e.chain, e.region).Inc()
	e.scored = true
	e.firstFeedAt = providerT0
	for _, o := range e.obs {
		if o.aggregator != "reference" {
			RecordBehindFirst(o.aggregator, e.chain, e.region, o.at.Sub(providerT0))
		}
	}
	// Awarded only now, past the single-participant return. These used to be
	// incremented inside the loop above, so a trade one feed alone reported
	// handed it a first that never entered the race count or the share
	// history: a numerator moving without its denominator, which is the same
	// defect that put OKX at 95.93% on Solana.
	if referenceFirst {
		headLagFirst.WithLabelValues("reference", e.chain, e.region).Inc()
	}
	for _, w := range winners {
		headLagFirst.WithLabelValues(w, e.chain, e.region).Inc()
	}
	if runnerUp, margin, ok := raceMargin(e.obs, winner, providerT0); ok {
		headLagWinMargin.WithLabelValues(winner, runnerUp, marginBand(margin), e.chain, e.region).Inc()
	}

	pk := pairKey(e.chain, e.region)
	shares := b.raw.add(pk, raceResult{at: e.closedAt, winners: winners})
	publishShares(headLagFirstShare, e.chain, e.region, shares)
	b.scoreComplete(e, hash)
}

func (b *raceBook) scoreComplete(e *raceEntry, hash string) {
	feeds := e.feeds()
	verdict := tradeVerdict{venues: poolVenues(e.chain), makerTrust: map[string]rejection{}, all: e.reports}
	for _, a := range feeds {
		verdict.makerTrust[a] = b.audit.trust(a, e.chain)
	}
	b.audit.offer(makerAuditJob{chain: e.chain, region: e.region, hash: hash, makers: firstMakers(e.reports)}, e.closedAt)
	pk := pairKey(e.chain, e.region)
	winner := ""
	var winnerAt time.Time
	for _, a := range feeds {
		b.complete.note(pk, a)
		at, outcome := verdict.firstComplete(a)
		RecordReportVerdict(a, e.chain, e.region, string(outcome))
		if outcome != reportComplete {
			continue
		}
		if winner == "" || at.Before(winnerAt) {
			winner, winnerAt = a, at
		}
	}
	if winner == "" {
		b.republishComplete(e.chain, e.region, e.closedAt)
		return
	}
	headLagCompleteRaces.WithLabelValues(e.chain, e.region).Inc()
	shares := b.complete.add(pk, raceResult{at: e.closedAt, winners: []string{winner}})
	publishShares(headLagCompleteFirstShare, e.chain, e.region, shares)
}

func firstMakers(reports []reportObs) map[string]string {
	makers := map[string]string{}
	for _, o := range reports {
		if _, ok := makers[o.aggregator]; !ok && o.report.maker != "" {
			makers[o.aggregator] = o.report.maker
		}
	}
	return makers
}

func (e *raceEntry) feeds() []string {
	feeds := []string{}
	seen := map[string]bool{}
	for _, o := range e.obs {
		if o.aggregator == "reference" || seen[o.aggregator] {
			continue
		}
		seen[o.aggregator] = true
		feeds = append(feeds, o.aggregator)
	}
	return feeds
}

// raceMargin returns the runner-up feed and how far behind the winner it
// arrived. Our node is not a feed and is skipped, as in the share.
func raceMargin(obs []raceObs, winner string, winnerAt time.Time) (string, time.Duration, bool) {
	runnerUp := ""
	var at time.Time
	for _, o := range obs {
		if o.aggregator == "reference" || o.aggregator == winner {
			continue
		}
		if runnerUp == "" || o.at.Before(at) {
			runnerUp, at = o.aggregator, o.at
		}
	}
	if runnerUp == "" {
		return "", 0, false
	}
	return runnerUp, at.Sub(winnerAt), true
}

func marginBand(d time.Duration) string {
	switch {
	case d <= time.Millisecond:
		return "le1ms"
	case d <= 5*time.Millisecond:
		return "le5ms"
	case d <= 20*time.Millisecond:
		return "le20ms"
	case d <= 100*time.Millisecond:
		return "le100ms"
	}
	return "gt100ms"
}

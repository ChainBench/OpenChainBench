package main

import (
	"net/http"
	"os"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

// Prom metrics for the pumpfun-launch-ws harness. Names follow the
// `<bench>_<measurement>_<unit>` OCB convention. Series carry
// {provider, commitment} plus static {region, chain} ConstLabels bound at
// process startup.
//
// Commitment is a first-class label because pumpdata.fun serves the same
// stream at shred and confirmed commitment and the two are not comparable
// on one axis: the spec ranks feeds within a commitment class.
//
// Region resolution order at startup: REGION, then RAILWAY_REPLICA_REGION
// (Railway auto-sets it), then the us-east default that matches the
// pump.fun infra the feeds are measured against. Set REGION explicitly on
// each replica to guarantee a stable value across redeploys.
var region = resolveRegion()

func resolveRegion() string {
	if r := os.Getenv("REGION"); r != "" {
		return r
	}
	if r := os.Getenv("RAILWAY_REPLICA_REGION"); r != "" {
		return r
	}
	return "us-east"
}

var baseLabels = prometheus.Labels{"region": region, "chain": "solana"}

var (
	// lagVsFirst is the within-class reference: how far behind the first
	// live report of the feed's own commitment class it was, in
	// milliseconds. A class with a single live reporter reads 0 by
	// construction; the headline is lagVsChain.
	lagVsFirst = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:        "pumpfun_launch_ws_lag_vs_first_milliseconds",
			Help:        "Milliseconds between a feed's live report of a pump.fun launch and the first live report in the same commitment class. The first feed in the class reads 0. Replayed (catch-up) reports, reports while the feed was disconnected, backfilled launches and launches held during a ground truth gap carry no sample. Within-class reference only, not comparable between commitment classes.",
			Buckets:     []float64{1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000},
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	// lagVsChain is the headline metric: how far behind the chain's
	// confirmed receipt a feed was. Signed: a shred-class feed reports
	// before the transaction is confirmed and reads negative. Backfilled
	// (catch-up) launches carry no sample: their ground truth time is the
	// backfill's wall clock, not the chain's.
	lagVsChain = promauto.NewHistogramVec(
		prometheus.HistogramOpts{
			Name:        "pumpfun_launch_ws_lag_vs_chain_milliseconds",
			Help:        "The headline metric. Milliseconds between a feed's live report of a pump.fun launch and the harness's receipt of the chain's confirmed create transaction. Signed: negative means the feed reported before confirmation (shred class), positive means after. Backfilled launches carry no sample.",
			Buckets:     []float64{-60000, -10000, -2000, -500, -100, 0, 100, 500, 2000, 10000, 60000},
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	coveragePct = promauto.NewGaugeVec(
		prometheus.GaugeOpts{
			Name:        "pumpfun_launch_ws_coverage_pct",
			Help:        "Percentage of chain-confirmed pump.fun launches in the rolling 24h window that this feed reported live. Backfilled launches count in the denominator; replayed (catch-up) reports do not count for coverage, they count as recovered. Launches during feed downtime count as misses, not exclusions.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	firstSharePct = promauto.NewGaugeVec(
		prometheus.GaugeOpts{
			Name:        "pumpfun_launch_ws_first_share_pct",
			Help:        "Percentage of launches this feed reported live that it was also first to report live within its commitment class.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	missedTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_missed_total",
			Help:        "Chain-confirmed launches this feed had not reported live by the miss deadline (ground truth receipt plus 30s). A late ground truth confirmation decrements this internally and surfaces as gt_late_total: corrected misses are missed_total minus gt_late_total.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	missedWhileDisconnected = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_missed_while_disconnected_total",
			Help:        "Subset of missed launches where the feed was disconnected when the launch became reportable. For backfilled launches the whole ground truth gap window counts as the reportable window. These are misses, not exclusions: downtime is measured, not forgiven.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	excludedDisconnect = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_excluded_disconnect_total",
			Help:        "Launches excluded from latency observation because the feed was disconnected when the launch became reportable, or the report arrived via replay. Excluded from latency, never from coverage.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	unconfirmedReports = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_unconfirmed_reports_total",
			Help:        "Reports a feed delivered for a mint the chain never confirmed within the 5 minute ground truth grace: shred intents that reverted. Reports that arrived while the ground truth could not read the slot are unverifiable, not unconfirmed, and are counted separately.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	unverifiableReports = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_unverifiable_reports_total",
			Help:        "Reports a feed delivered for a mint the ground truth never confirmed, where the launch sat in a slot the backfill could not read or the backfill budget never reached. The feed's share of the blame is zero until the ground truth says otherwise; a late confirmation decrements this and surfaces as gt_late_total.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	recoveredTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_recovered_total",
			Help:        "Replay reports: a feed delivered a launch only after a reconnect replay, for a mint it had not reported live. A recovery is not coverage and never a latency win; it is its own number so a feed that survives outages by replaying is visible.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	gtLateTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_gt_late_total",
			Help:        "Corrections: launches the ground truth confirmed after the race book had already penalized a feed for the missing launch. Each late confirmation decrements the earlier missed or unconfirmed count and adds one here; the corrected count is missed_total minus gt_late_total.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	revertedTotal = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_reverted_total",
			Help:        "pumpdata.fun revert frames seen on the shred stream: shred events the provider itself flags as never landing.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	shredDownSeconds = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_shred_down_seconds_total",
			Help:        "Seconds the provider's upstream shred feed was not live, as observed between the provider's own liveness announcements (hello shred_live, feed frames) while connected. Each observed down interval is charged in one lump at the next state change or at the end of the connection, so an outage in progress is not in the counter until it ends.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	decodeErrors = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_decode_errors_total",
			Help:        "Frames a feed delivered that the adapter could not decode. A rising rate means the provider's protocol moved; the frames are skipped, never counted as launches.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment"},
	)

	commitmentAtReceipt = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_commitment_at_receipt_total",
			Help:        "Chain confirmation status read back for sampled launch reports, by provider, feed commitment, and status (processed, confirmed, finalized, unknown). The sample is a deterministic one-in-ten per feed and covers only reports carrying a transaction signature — PumpPortal today; pumpdata rows carry signatures only under sigs=1, which the harness never requests (see methodology). Each reading is the RPC node's view one round trip after receipt, not a floor at receipt.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment", "status"},
	)

	commitmentSampleDropped = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_commitment_sample_dropped_total",
			Help:        "Reports not sampled for commitment_at_receipt, by provider, feed commitment, and reason: no_signature (the feed sends no transaction signature), replayed (catch-up reports are excluded by design), rate_limited (the shared 500ms RPC rate limit; samples are dropped, never deferred). Makes an empty commitment_at_receipt diagnosable instead of silent.",
			ConstLabels: baseLabels,
		},
		[]string{"provider", "commitment", "reason"},
	)

	launchesTotal = promauto.NewCounter(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_launches_total",
			Help:        "Chain-confirmed pump.fun launches seen by the ground truth since process start. The denominator every coverage percentage is computed against.",
			ConstLabels: baseLabels,
		},
	)

	slotsUnreadable = promauto.NewCounter(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_slots_unreadable_total",
			Help:        "Slots the ground truth backfill could not read via getBlock. A rising rate means ground truth gaps: coverage denominators lag behind reality.",
			ConstLabels: baseLabels,
		},
	)

	feedReconnects = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_feed_reconnects_total",
			Help:        "WebSocket reconnections per feed since process start. Sustained non-zero rate flags an unstable endpoint.",
			ConstLabels: baseLabels,
		},
		[]string{"feed"},
	)

	feedDisconnectedSeconds = promauto.NewCounterVec(
		prometheus.CounterOpts{
			Name:        "pumpfun_launch_ws_feed_disconnected_seconds_total",
			Help:        "Total seconds each feed spent disconnected since process start. Downtime is excluded from latency observation but counted here and in coverage misses.",
			ConstLabels: baseLabels,
		},
		[]string{"feed"},
	)

	feedHealth = promauto.NewGaugeVec(
		prometheus.GaugeOpts{
			Name:        "pumpfun_launch_ws_feed_health",
			Help:        "1 when the feed's WebSocket is connected, 0 when disconnected or dialing.",
			ConstLabels: baseLabels,
		},
		[]string{"feed"},
	)
)

// StartMetricsServer binds /metrics + /health + /logs on addr. Blocking
// call, run in its own goroutine.
func StartMetricsServer(addr string) error {
	mux := http.NewServeMux()
	mux.Handle("/metrics", promhttp.Handler())
	mux.Handle("/logs", logsHandler())
	mux.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("ok"))
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("pumpfun-launch-ws harness · OpenChainBench № 319"))
	})
	return http.ListenAndServe(addr, mux)
}

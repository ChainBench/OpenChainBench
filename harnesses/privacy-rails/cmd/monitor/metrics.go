package main

import (
	"github.com/prometheus/client_golang/prometheus"
)

// Label cardinality is bounded by construction: route slugs come from the
// compiled route list, assets from {XMR, ZEC}, directions from {buy, sell},
// amounts from the configured ladder (4 to 6 rungs), outcomes and reasons
// from closed vocabularies, address kinds from addr.Kind. Nothing a route
// returns is ever used as a label value verbatim.

// `kind` is buy or sell and `bucket` is the trade size in USD ("25",
// "100", "1000", "10000"): the site injects its kind and bucket tabs into
// every selector, so the label names are the site's dimension names.
var cellLabels = []string{"route", "cohort", "asset", "kind", "bucket"}

var (
	routeCostBps = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_cost_bps",
		Help: "Value lost between what leaves and what arrives, in basis points of what leaves, at the reference mid of the same snapshot. All-in: fees the route's quote leaves out are added (see privacy_route_added_fee_bps). Can be negative. Only set on an ok probe.",
	}, cellLabels)
	routeAddedFeeBps = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_added_fee_bps",
		Help: "Part of privacy_route_cost_bps the harness added because the route's own quote did not include it, by component.",
	}, append(append([]string{}, cellLabels...), "component"))
	routeAnnouncedSeconds = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_announced_seconds",
		Help: "The route's own announced time for this cell. Absent when the route announces none: never zero for 'not announced'.",
	}, cellLabels)
	routeIndicative = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_indicative",
		Help: "1 when the cost comes from a displayed rate rather than a quote for this size.",
	}, cellLabels)
	routeDestinationOK = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_destination_ok",
		Help: "1 when the route delivers the native asset to the bench's destination class: for a ZEC buy, the Orchard-only unified address (measured by the address probe, or documented by the route where it has no probe); 1 for every other cell. 0 when it does not; absent when unknown, which keeps the route out of the ranking.",
	}, cellLabels)
	routeFeesComplete = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_fees_complete",
		Help: "1 when every fee of the route is inside privacy_route_cost_bps; 0 when a fee could not be sourced, which makes the route not comparable.",
	}, cellLabels)
	routeProbeTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "privacy_route_probe_total",
		Help: "Probes by outcome: ok, refused, outage, not_listed, rate_limited, ref_stale. Availability = ok / (ok + refused + outage).",
	}, append(append([]string{}, cellLabels...), "outcome"))
	routeReasonTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "privacy_route_reason_total",
		Help: "Non-ok probes by the bounded reason the route gave.",
	}, append(append([]string{}, cellLabels...), "outcome", "reason"))
	routeLastOutcome = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_last_outcome",
		Help: "1 on the outcome of the most recent probe of the cell, 0 on the others.",
	}, append(append([]string{}, cellLabels...), "outcome"))
	routeMaxUnder1Pct = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_route_max_size_under_1pct_usd",
		Help: "Largest trade under 100 bps of cost. method=book: walked on the order book, exact. method=ladder: the largest probed rung under 100 bps, a lower bound.",
	}, []string{"route", "cohort", "asset", "kind", "method"})
	p2pOffers = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_p2p_offers",
		Help: "Live offers (eigenwallet: makers) on the no-account swap and P2P venues, by the side a reader takes: kind=buy counts offers that sell the asset.",
	}, []string{"route", "asset", "kind"})
	bookDepth1Pct = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_book_depth_1pct_usd",
		Help: "Order book depth within 1% of the book's own mid, USD, by side.",
	}, []string{"route", "asset", "side"})
	bookProbeTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "privacy_book_probe_total",
		Help: "Order book reads by outcome.",
	}, []string{"route", "asset", "outcome"})

	zecAddrAccepted = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_zec_address_accepted",
		Help: "1 if the route accepted this kind of Zcash destination on the last probe, 0 if it refused it. kind: transparent, orchard_only_ua, ua_with_transparent, sapling_only.",
	}, []string{"route", "kind"})
	zecAddrProbeTotal = prometheus.NewCounterVec(prometheus.CounterOpts{
		Name: "privacy_zec_address_probe_total",
		Help: "Zcash destination probes by kind and outcome.",
	}, []string{"route", "kind", "outcome", "reason"})
	zecShieldedVerdict = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_zec_shielded_verdict",
		Help: "1 if the route accepts the Orchard-only destination, 0 if it refuses it. Set only when the transparent control was accepted in the same cycle; absent otherwise, because a refusal of both proves nothing.",
	}, []string{"route"})

	thorXmrStep = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_thorchain_xmr_step",
		Help: "Monero opening on THORChain, one gauge per step, 1 when the step is observed done.",
	}, []string{"step"})
	wrappedGapBps = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_wrapped_gap_bps",
		Help: "Wrapped token mid against the native asset's reference mid, bps. Never ranked.",
	}, []string{"token", "venue", "asset"})
	deliveryStat = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_zec_delivery_observed",
		Help: "From public explorers: swaps settled to ZEC, by stat (count, delivered, refunded, median_delay_s) over the explorer window, and by destination kind.",
	}, []string{"route", "stat", "dest_kind"})

	refPriceUSD = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_ref_price_usd", Help: "Reference mid, median of the sources that answered.",
	}, []string{"asset"})
	refAgeSeconds = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_ref_age_seconds", Help: "Age of the reference mid when the cycle used it.",
	}, []string{"asset"})
	refSourceCount = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_ref_sources", Help: "Sources in the reference median this cycle.",
	}, []string{"asset"})
	refSourceUp = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_ref_source_up", Help: "1 if the reference source answered this cycle.",
	}, []string{"source"})

	addressCheck = prometheus.NewGaugeVec(prometheus.GaugeOpts{
		Name: "privacy_address_check_ok",
		Help: "1 if the configured test destination passed its checksum and receiver check at startup. A 0 disables every probe that uses it.",
	}, []string{"kind"})
	cycleSeconds = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "privacy_cycle_seconds", Help: "Duration of the last full cycle.",
	})
	// Wall time of one quote request, from the request to the parsed answer,
	// on the routes that quote over an API (order books are read once per
	// cycle and priced locally, so they have no per-quote latency). Only
	// answered requests are observed: ok and refused. A timeout or a 5xx is
	// an outage, counted in privacy_route_probe_total, never a latency.
	routeQuoteSeconds = prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name:    "privacy_route_quote_seconds",
		Help:    "Wall time of one answered quote request (ok or refused) on API routes, seconds.",
		Buckets: []float64{0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 8, 12, 20},
	}, []string{"route", "cohort", "asset", "kind"})

	lastCycleTS = prometheus.NewGauge(prometheus.GaugeOpts{
		Name: "privacy_last_cycle_timestamp_seconds", Help: "Unix time the last cycle finished.",
	})
)

func registerMetrics(region string) *prometheus.Registry {
	reg := prometheus.NewRegistry()
	wrapped := prometheus.WrapRegistererWith(prometheus.Labels{"region": region}, reg)
	wrapped.MustRegister(routeCostBps, routeAddedFeeBps, routeAnnouncedSeconds, routeIndicative,
		routeDestinationOK, routeFeesComplete, routeProbeTotal, routeReasonTotal, routeLastOutcome, routeMaxUnder1Pct, p2pOffers, bookDepth1Pct,
		bookProbeTotal, zecAddrAccepted, zecAddrProbeTotal, zecShieldedVerdict, thorXmrStep,
		wrappedGapBps, deliveryStat, refPriceUSD, refAgeSeconds, refSourceCount, refSourceUp,
		addressCheck, cycleSeconds, lastCycleTS, routeQuoteSeconds)
	return reg
}

func boolGauge(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

package main

import (
	"context"
	"time"
)

// Outcome is what one probe of one (route, asset, direction, amount) found.
// The four states the bench must never confuse are kept apart here, at the
// source, so no later step can merge them:
//
//	OutcomeOutage     the route did not answer: DNS, TLS, timeout, 5xx, or a
//	                  body we could not parse as the route's own format
//	OutcomeRefused    the route answered and said no, with a reason
//	OutcomeNotListed  the route answered and does not carry this asset or
//	                  pair at all (no pool, no market)
//	OutcomeOK         a real quote, which may well price a cost of zero or
//	                  below
//
// Two more exist so the availability ratio is honest about our own side:
// OutcomeRateLimited (we exceeded the route's limit; excluded from its
// availability) and OutcomeRefStale (the reference price was too old to
// compute a cost, so nothing is published for that cycle).
type Outcome string

const (
	OutcomeOK          Outcome = "ok"
	OutcomeRefused     Outcome = "refused"
	OutcomeOutage      Outcome = "outage"
	OutcomeNotListed   Outcome = "not_listed"
	OutcomeRateLimited Outcome = "rate_limited"
	OutcomeRefStale    Outcome = "ref_stale"
)

// Direction is buy (into the privacy asset) or sell (out of it).
type Direction string

const (
	Buy  Direction = "buy"
	Sell Direction = "sell"
)

// Cohort separates routes the bench never ranks together.
type Cohort string

const (
	CohortNoAccount Cohort = "no_account"
	CohortAccount   Cohort = "account"
	CohortBridge    Cohort = "bridge" // wrapped tokens: published, never ranked
)

// QuoteRequest asks a route for one cell of the grid. The counter-asset is
// the route's own choice (BTC, USDT, USDC...): Quote reports what it used.
type QuoteRequest struct {
	Asset     string // "XMR" or "ZEC"
	Direction Direction
	AmountUSD float64
	// RefUSD is the reference mid of Asset, CounterUSD the reference of the
	// counter-assets, both from the same snapshot. Amounts are sized from
	// them so every route is asked for the same dollar value.
	Ref *RefSnapshot
	// Destination for a buy (ZEC: the verified Orchard-only UA), refund
	// address for a sell.
	Destination string
	RefundTo    string
}

// Fee is one component of a route's cost that its quote did NOT already
// deduct, which the harness adds so routes are comparable.
type Fee struct {
	Component string  // "withdrawal", "network", "trading"
	USD       float64 // at the snapshot reference
	Source    string  // URL or endpoint it was read from
}

// Quote is one probe result.
type Quote struct {
	Outcome Outcome
	Reason  string // bounded vocabulary, see reasons.go

	Counter    string  // counter-asset symbol actually used
	InAmount   float64 // units of what was sent (counter on buy, asset on sell)
	OutAmount  float64 // units of what the route says arrives, net of its own fees
	AddedFees  []Fee   // fees not inside OutAmount, added by the harness
	Indicative bool    // a displayed rate, not a quote for this size
	// FeesIncomplete marks a cost that leaves out a fee the harness could
	// not source (e.g. a withdrawal fee no public page or API states). Such
	// a route is published but not comparable, and the bench says so.
	FeesIncomplete bool
	AnnouncedS     float64 // the route's own time estimate in seconds; 0 = not announced
	HasAnnounce    bool
}

// Route is one way to buy or sell a privacy asset. Every implementation
// lives in its own route_<name>.go file.
type Route interface {
	Slug() string
	Cohort() Cohort
	// Assets lists the assets and directions the route is probed on. A
	// pair the route does not carry is still probed when it is cheap to
	// learn, so "not listed" is a measured state rather than an omission.
	Cells() []Cell
	Quote(ctx context.Context, req QuoteRequest) Quote
	// Budget is the minimum spacing between two calls to this route.
	Budget() time.Duration
}

// Cell is one (asset, direction) the route is asked about.
type Cell struct {
	Asset     string
	Direction Direction
}

// BookRoute is implemented by order-book venues: depth within 1% of mid.
type BookRoute interface {
	Route
	Depth(ctx context.Context, asset string, ref *RefSnapshot) (bidUSD, askUSD float64, out Outcome, reason string)
}

// ZecAddressProber is implemented by routes that can be asked, read-only,
// whether they would pay a given Zcash destination.
type ZecAddressProber interface {
	Route
	AcceptsZecAddress(ctx context.Context, address string, ref *RefSnapshot) (accepted bool, out Outcome, reason string)
}

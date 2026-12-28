package main

// Reasons are a closed vocabulary so the `reason` label stays bounded. A
// route maps whatever text its API returns onto one of these; anything it
// cannot map becomes ReasonOther and the raw text goes to the log only.
const (
	ReasonNone         = ""
	ReasonTimeout      = "timeout"
	ReasonNetwork      = "network"
	ReasonHTTP5xx      = "http_5xx"
	ReasonAuth         = "auth_required"
	ReasonRateLimited  = "rate_limited"
	ReasonBadBody      = "unexpected_body"
	ReasonInternal     = "internal"
	ReasonBelowMin     = "below_minimum"
	ReasonAboveMax     = "above_maximum"
	ReasonNoLiquidity  = "insufficient_liquidity"
	ReasonHalted       = "halted"
	ReasonPairDisabled = "pair_disabled"
	ReasonNotListed    = "not_listed"
	ReasonBadAddress   = "address_rejected"
	ReasonRefStale     = "reference_stale"
	ReasonNoOffers     = "no_offers"
	ReasonOther        = "other"
)

var knownReasons = map[string]bool{
	ReasonTimeout: true, ReasonNetwork: true, ReasonHTTP5xx: true, ReasonAuth: true,
	ReasonRateLimited: true, ReasonBadBody: true, ReasonInternal: true, ReasonBelowMin: true,
	ReasonAboveMax: true, ReasonNoLiquidity: true, ReasonHalted: true, ReasonPairDisabled: true,
	ReasonNotListed: true, ReasonBadAddress: true, ReasonRefStale: true, ReasonNoOffers: true,
	ReasonOther: true,
}

// boundReason keeps the label vocabulary closed even if a route returns
// something new.
func boundReason(r string) string {
	if r == "" || knownReasons[r] {
		return r
	}
	return ReasonOther
}

package main

import (
	"context"
	"encoding/json"
	"time"
)

// eigenwallet (formerly UnstoppableSwap): BTC to XMR atomic swaps against
// independent makers, no account. The public maker directory lists each
// maker's price (satoshis per XMR) and its swap range (satoshis of BTC).
// A maker's price holds for any amount inside its range, so for a given
// size the best route is the cheapest maker whose range contains it.
//
// Buy only: the protocol swaps BTC into XMR, not back (methodology).
// Fees: the price is the maker's all-in rate; the protocol takes nothing.
// The fee of the user's own Bitcoin lock transaction is excluded here as it
// is on every route (it is the same send from the user's wallet), and the
// small Monero sweep fee is noted in the methodology rather than added.

const eigenwalletList = "https://api.unstoppableswap.net/api/list"

type eigenMaker struct {
	PeerID  string      `json:"peerId"`
	Testnet bool        `json:"testnet"`
	Price   json.Number `json:"price"`
	Min     json.Number `json:"minSwapAmount"`
	Max     json.Number `json:"maxSwapAmount"`
}

type Eigenwallet struct {
	cache    []eigenMaker
	cachedAt time.Time
	cacheOut Outcome
	cacheWhy string
}

func (*Eigenwallet) Slug() string          { return "eigenwallet" }
func (*Eigenwallet) Cohort() Cohort        { return CohortNoAccount }
func (*Eigenwallet) Budget() time.Duration { return 0 } // one list per cycle, cached
func (*Eigenwallet) Cells() []Cell         { return []Cell{{"XMR", Buy}} }

func (e *Eigenwallet) makers(ctx context.Context, ref *RefSnapshot) ([]eigenMaker, Outcome, string) {
	if fresh(e.cachedAt, ref) {
		return e.cache, e.cacheOut, e.cacheWhy
	}
	r := doJSON(ctx, "GET", eigenwalletList, nil, nil)
	e.cachedAt = time.Now()
	e.cache, e.cacheOut, e.cacheWhy = parseEigenwallet(r)
	if e.cacheOut == OutcomeOK || e.cacheWhy == ReasonNoOffers {
		p2pOffers.WithLabelValues("eigenwallet", "XMR", "buy").Set(float64(len(e.cache)))
	} else {
		p2pOffers.DeleteLabelValues("eigenwallet", "XMR", "buy")
	}
	return e.cache, e.cacheOut, e.cacheWhy
}

func parseEigenwallet(r HTTPResult) ([]eigenMaker, Outcome, string) {
	if r.Outcome != "" {
		return nil, r.Outcome, r.Reason
	}
	var all []eigenMaker
	if decode(r, &all) != nil {
		return nil, OutcomeOutage, ReasonBadBody
	}
	var live []eigenMaker
	seen := map[string]bool{}
	for _, m := range all {
		if m.Testnet || m.PeerID == "" || seen[m.PeerID] {
			continue // testnet makers quote play money; one peer is one maker
		}
		seen[m.PeerID] = true
		live = append(live, m)
	}
	if len(live) == 0 {
		return nil, OutcomeRefused, ReasonNoOffers
	}
	return live, OutcomeOK, ""
}

func (e *Eigenwallet) Quote(ctx context.Context, req QuoteRequest) Quote {
	if req.Asset != "XMR" || req.Direction != Buy {
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	}
	ms, out, why := e.makers(ctx, req.Ref)
	if out != OutcomeOK {
		return Quote{Outcome: out, Reason: why}
	}
	return quoteEigen(req, ms)
}

func quoteEigen(req QuoteRequest, ms []eigenMaker) Quote {
	btc, ok := sizeIn(req, "BTC")
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	sats := btc * 1e8
	best := 0.0
	below, above := false, false
	for _, m := range ms {
		p, e1 := m.Price.Float64()
		lo, e2 := m.Min.Float64()
		hi, e3 := m.Max.Float64()
		if e1 != nil || e2 != nil || e3 != nil || p <= 0 {
			continue
		}
		if sats < lo {
			below = true
			continue
		}
		if sats > hi {
			above = true
			continue
		}
		if best == 0 || p < best {
			best = p
		}
	}
	if best == 0 {
		switch {
		case below && !above:
			return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
		case above:
			return Quote{Outcome: OutcomeRefused, Reason: ReasonAboveMax}
		}
		return Quote{Outcome: OutcomeRefused, Reason: ReasonNoOffers}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: btc, OutAmount: sats / best}
}

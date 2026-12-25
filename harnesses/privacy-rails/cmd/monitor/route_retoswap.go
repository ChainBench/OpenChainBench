package main

import (
	"context"
	"time"
)

// RetoSwap: the one public Haveno network, P2P with 2-of-3 multisig escrow
// and an arbitrator, no account. Its book is only machine-readable through
// a third-party aggregator, haveno.markets, which states "Data from:
// Retoswap". The BTC_XMR market is priced in XMR per BTC.
//
// Side mapping is INFERRED, not documented: the aggregator does not say
// which side a "bid" is on. Read with the usual base/quote convention (base
// BTC, quote XMR) the book is uncrossed and consistent with the Kraken mid
// on 2026-12-24, so:
//
//	buy XMR with BTC:  sell BTC into a bid (bidder pays `price` XMR per BTC)
//	sell XMR for BTC:  buy BTC from an ask (asker wants `price` XMR per BTC)
//
// A crossed book (best bid above best ask) is never priced: it would mean
// the mapping is wrong or the data is stale, and either way the number
// would be fiction.
//
// Fees added: the network's taker fee on crypto pairs, 0.8%, read from the
// aggregator's /networks endpoint and the Haveno-Reto docs on 2026-12-24.
// The security deposit is refundable and not a cost.

const (
	retoDepth    = "https://haveno.markets/api/v1/depth/BTC_XMR?level=2"
	retoTakerFee = 0.008
)

type retoOffer struct {
	Amount    float64 `json:"amount"` // BTC
	MinAmount float64 `json:"min_amount"`
	Price     float64 `json:"price"` // XMR per BTC
}

type RetoSwap struct {
	cacheB, cacheA []retoOffer
	cachedAt       time.Time
	cacheOut       Outcome
	cacheWhy       string
}

func (*RetoSwap) Slug() string          { return "retoswap" }
func (*RetoSwap) Cohort() Cohort        { return CohortNoAccount }
func (*RetoSwap) Budget() time.Duration { return 0 }
func (*RetoSwap) Cells() []Cell         { return []Cell{{"XMR", Buy}, {"XMR", Sell}} }

func parseReto(r HTTPResult) ([]retoOffer, []retoOffer, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	if r.Status == 404 {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	var body struct {
		Bids []retoOffer `json:"bids"`
		Asks []retoOffer `json:"asks"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if len(body.Bids) == 0 && len(body.Asks) == 0 {
		return nil, nil, OutcomeRefused, ReasonNoOffers
	}
	bestBid, bestAsk := 0.0, 0.0
	for _, o := range body.Bids {
		if o.Price > bestBid {
			bestBid = o.Price
		}
	}
	for _, o := range body.Asks {
		if bestAsk == 0 || o.Price < bestAsk {
			bestAsk = o.Price
		}
	}
	if bestBid > 0 && bestAsk > 0 && bestBid >= bestAsk {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	return body.Bids, body.Asks, OutcomeOK, ""
}

func (r *RetoSwap) Quote(ctx context.Context, req QuoteRequest) Quote {
	if req.Asset != "XMR" {
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	}
	if !fresh(r.cachedAt, req.Ref) {
		r.cacheB, r.cacheA, r.cacheOut, r.cacheWhy = parseReto(doJSON(ctx, "GET", retoDepth, nil, nil))
		r.cachedAt = time.Now()
		if r.cacheOut == OutcomeOK || r.cacheWhy == ReasonNoOffers {
			// Buying XMR takes a bid (see the side mapping above).
			p2pOffers.WithLabelValues("retoswap", "XMR", "buy").Set(float64(len(r.cacheB)))
			p2pOffers.WithLabelValues("retoswap", "XMR", "sell").Set(float64(len(r.cacheA)))
		} else {
			p2pOffers.DeletePartialMatch(map[string]string{"route": "retoswap"})
		}
	}
	if r.cacheOut != OutcomeOK {
		return Quote{Outcome: r.cacheOut, Reason: r.cacheWhy}
	}
	return quoteReto(req, r.cacheB, r.cacheA)
}

// quoteReto takes one offer whole or in part: Haveno trades are one offer
// against one taker, so sizes are not summed across offers.
func quoteReto(req QuoteRequest, bids, asks []retoOffer) Quote {
	btc, ok := sizeIn(req, "BTC")
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	side := bids
	if req.Direction == Sell {
		side = asks
	}
	best := 0.0
	below, above := false, false
	for _, o := range side {
		if btc < o.MinAmount {
			below = true
			continue
		}
		if btc > o.Amount {
			above = true
			continue
		}
		if req.Direction == Buy && o.Price > best {
			best = o.Price // most XMR per BTC
		}
		if req.Direction == Sell && (best == 0 || o.Price < best) {
			best = o.Price // fewest XMR per BTC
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
	btcUSD, _ := req.Ref.Price("BTC")
	fee := Fee{Component: "trading", USD: btc * retoTakerFee * btcUSD, Source: "haveno.markets /api/v1/networks (reto taker 0.008 crypto), read 2026-12-24"}
	if req.Direction == Buy {
		return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: btc, OutAmount: btc * best, AddedFees: []Fee{fee}}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: btc * best, OutAmount: btc, AddedFees: []Fee{fee}}
}

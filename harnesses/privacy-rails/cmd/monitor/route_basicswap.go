package main

import (
	"context"
	"strconv"
	"time"
)

// BasicSwap: adaptor-signature atomic swaps, no account. The public
// orderbook.json is a collector's view of the offers broadcast on the
// network. An offer is (coin_from -> coin_to) at a fixed `rate` (coin_to per
// coin_from), negotiable in amount down to `min_bid_amount` (coin_from
// units), and live until timestamp + time_valid.
//
//	buy XMR with BTC:  take an XMR -> BTC offer; rate is BTC per XMR
//	sell XMR for BTC:  take a BTC -> XMR offer; rate is XMR per BTC
//
// A posted rate is an offer, not a fill: the maker still has to accept the
// bid. The methodology says so; the cost is the offer as posted.
// BasicSwap takes no protocol fee. Each side pays its own lock and redeem
// transactions, which are excluded here like the user's own send on every
// other route, and noted.

const basicswapBook = "https://orderbook.basicswapdex.com/orderbook.json"

type bsOffer struct {
	CoinFrom   string  `json:"coin_from"`
	CoinTo     string  `json:"coin_to"`
	AmountFrom string  `json:"amount_from_str"`
	MinBid     string  `json:"min_bid_amount_str"`
	Rate       float64 `json:"rate"`
	Timestamp  int64   `json:"timestamp"`
	TimeValid  int64   `json:"time_valid"`
}

type BasicSwap struct {
	cache    []bsOffer
	cachedAt time.Time
	cacheOut Outcome
	cacheWhy string
	now      func() time.Time
}

func (*BasicSwap) Slug() string          { return "basicswap" }
func (*BasicSwap) Cohort() Cohort        { return CohortNoAccount }
func (*BasicSwap) Budget() time.Duration { return 0 }
func (*BasicSwap) Cells() []Cell {
	// ZEC is probed too: BasicSwap does not list it, and that is measured.
	return []Cell{{"XMR", Buy}, {"XMR", Sell}, {"ZEC", Buy}, {"ZEC", Sell}}
}

func (b *BasicSwap) offers(ctx context.Context, ref *RefSnapshot) ([]bsOffer, Outcome, string) {
	if fresh(b.cachedAt, ref) {
		return b.cache, b.cacheOut, b.cacheWhy
	}
	r := doJSON(ctx, "GET", basicswapBook, nil, nil)
	b.cachedAt = time.Now()
	b.cache, b.cacheOut, b.cacheWhy = parseBasicSwap(r)
	if b.cacheOut == OutcomeOK {
		now := time.Now().Unix()
		for _, a := range []string{"XMR", "ZEC"} {
			buy, sell := 0, 0
			for _, o := range b.cache {
				if o.Timestamp+o.TimeValid <= now {
					continue
				}
				if o.CoinFrom == a && o.CoinTo == "BTC" {
					buy++
				}
				if o.CoinFrom == "BTC" && o.CoinTo == a {
					sell++
				}
			}
			p2pOffers.WithLabelValues("basicswap", a, "buy").Set(float64(buy))
			p2pOffers.WithLabelValues("basicswap", a, "sell").Set(float64(sell))
		}
	} else {
		p2pOffers.DeletePartialMatch(map[string]string{"route": "basicswap"})
	}
	return b.cache, b.cacheOut, b.cacheWhy
}

func parseBasicSwap(r HTTPResult) ([]bsOffer, Outcome, string) {
	if r.Outcome != "" {
		return nil, r.Outcome, r.Reason
	}
	var body struct {
		Offers []bsOffer `json:"offers"`
	}
	if decode(r, &body) != nil || body.Offers == nil {
		return nil, OutcomeOutage, ReasonBadBody
	}
	return body.Offers, OutcomeOK, ""
}

func (b *BasicSwap) Quote(ctx context.Context, req QuoteRequest) Quote {
	os, out, why := b.offers(ctx, req.Ref)
	if out != OutcomeOK {
		return Quote{Outcome: out, Reason: why}
	}
	now := time.Now
	if b.now != nil {
		now = b.now
	}
	return quoteBasicSwap(req, os, now().Unix())
}

func quoteBasicSwap(req QuoteRequest, os []bsOffer, now int64) Quote {
	assetUnits, ok1 := sizeIn(req, req.Asset)
	btcUnits, ok2 := sizeIn(req, "BTC")
	if !ok1 || !ok2 {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	from, to := req.Asset, "BTC" // maker sells the asset for BTC: we buy
	need := assetUnits
	if req.Direction == Sell {
		from, to = "BTC", req.Asset // maker sells BTC for the asset: we sell
		need = btcUnits
	}
	listed := false
	bestRate := 0.0
	below, above := false, false
	for _, o := range os {
		if (o.CoinFrom == req.Asset || o.CoinTo == req.Asset) && (o.CoinFrom == "BTC" || o.CoinTo == "BTC") {
			listed = true
		}
		if o.CoinFrom != from || o.CoinTo != to || o.Rate <= 0 {
			continue
		}
		if o.Timestamp+o.TimeValid <= now {
			continue
		}
		amt, e1 := strconv.ParseFloat(o.AmountFrom, 64)
		mn, e2 := strconv.ParseFloat(o.MinBid, 64)
		if e1 != nil || e2 != nil {
			continue
		}
		if need < mn {
			below = true
			continue
		}
		if need > amt {
			above = true
			continue
		}
		// buy: rate is BTC paid per asset unit; sell: rate is asset given per
		// BTC received. Both directions want the lowest rate.
		if bestRate == 0 || o.Rate < bestRate {
			bestRate = o.Rate
		}
	}
	if !listed {
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	}
	if bestRate == 0 {
		switch {
		case below && !above:
			return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
		case above:
			return Quote{Outcome: OutcomeRefused, Reason: ReasonAboveMax}
		}
		return Quote{Outcome: OutcomeRefused, Reason: ReasonNoOffers}
	}
	if req.Direction == Buy {
		return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: assetUnits * bestRate, OutAmount: assetUnits}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: btcUnits * bestRate, OutAmount: btcUnits}
}

package main

import (
	"context"
	"encoding/json"
	"errors"
	"math"
	"sort"
	"strconv"
	"sync"
	"time"
)

// Order-book venues (the "account" cohort). There is no quote to ask for:
// the harness walks the public book itself, so every fee is one it adds,
// each with the page or endpoint it was read from:
//
//	buy:  spend the dollar amount in the counter-asset, walk the asks, pay
//	      the taker fee on the notional, then the venue's withdrawal fee in
//	      the asset (the coins have to leave the venue to be yours)
//	sell: walk the bids with the dollar amount of the asset, pay the taker
//	      fee on the proceeds. The end state is a counter-asset balance on
//	      the account, the same end state for every venue in the cohort, so
//	      no fiat or stablecoin withdrawal is added; deposits are free on
//	      every venue below (checked per venue in the methodology).

type level struct{ P, Q float64 }

// Market is one (venue, asset) book with the fees that apply to it.
type Market struct {
	Asset       string
	Counter     string  // USD, USDT, USDC
	TakerFee    float64 // fraction, base tier
	WithdrawFee float64 // in units of Asset
	WithdrawPct float64 // a percentage part of the withdrawal fee, fraction of the amount withdrawn
	FeeSource   string
	Fetch       func(ctx context.Context) ([]level, []level, Outcome, string) // bids desc, asks asc
	NoBuy       bool                                                          // e.g. book exists but the venue disables market orders
	// WithdrawUnknown: no public source states the withdrawal fee, so a buy
	// cannot be priced all-in and is flagged rather than guessed.
	WithdrawUnknown bool
	// TakerUnknown: no public source states the base-tier taker fee, so no
	// cost of this market is all-in in either direction.
	TakerUnknown bool
	// ShieldedWithdraw is what the venue's own help pages say about ZEC
	// withdrawals to a shielded (Orchard / unified) address: "yes", "no",
	// or "" when no page we could read states it.
	ShieldedWithdraw string
}

type BookVenue struct {
	slug    string
	markets []Market
	budget  time.Duration
}

func (v *BookVenue) Slug() string          { return v.slug }
func (v *BookVenue) Cohort() Cohort        { return CohortAccount }
func (v *BookVenue) Budget() time.Duration { return v.budget }
func (v *BookVenue) market(a string) *Market {
	for i := range v.markets {
		if v.markets[i].Asset == a {
			return &v.markets[i]
		}
	}
	return nil
}

func (v *BookVenue) Cells() []Cell {
	var out []Cell
	for _, m := range v.markets {
		out = append(out, Cell{m.Asset, Buy}, Cell{m.Asset, Sell})
	}
	return out
}

// bookCache keeps one fetch per (asset, cycle) so the four amounts of a cell
// are priced on the same book.
type bookSnap struct {
	at         time.Time
	bids, asks []level
	out        Outcome
	reason     string
}

var (
	bookCache   = map[string]*bookSnap{}
	bookKeyMu   = map[string]*sync.Mutex{}
	bookCacheMu sync.Mutex
)

// book fetches once per (venue, asset) per reference snapshot. The lock is
// per key, so a hanging venue never holds up another venue's fetch.
func (v *BookVenue) book(ctx context.Context, m *Market, ref *RefSnapshot) *bookSnap {
	key := v.slug + "/" + m.Asset
	bookCacheMu.Lock()
	km, ok := bookKeyMu[key]
	if !ok {
		km = &sync.Mutex{}
		bookKeyMu[key] = km
	}
	bookCacheMu.Unlock()
	km.Lock()
	defer km.Unlock()
	bookCacheMu.Lock()
	cached, hit := bookCache[key]
	bookCacheMu.Unlock()
	if hit && fresh(cached.at, ref) {
		return cached
	}
	bids, asks, out, reason := m.Fetch(ctx)
	b := &bookSnap{at: time.Now(), bids: bids, asks: asks, out: out, reason: reason}
	if out == OutcomeOK && (len(bids) == 0 || len(asks) == 0) {
		// An empty book is not a zero and not an outage: no offers.
		b.out, b.reason = OutcomeRefused, ReasonNoOffers
	}
	bookCacheMu.Lock()
	bookCache[key] = b
	bookCacheMu.Unlock()
	return b
}

// fresh: a cached read is reused only within the cycle of the reference it
// is priced against, so a book never meets a newer reference.
func fresh(at time.Time, ref *RefSnapshot) bool {
	if ref == nil {
		return time.Since(at) < 2*time.Minute
	}
	return !at.Before(ref.At) && time.Since(at) < 2*time.Minute
}

func (v *BookVenue) Quote(ctx context.Context, req QuoteRequest) Quote {
	m := v.market(req.Asset)
	if m == nil {
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	}
	if req.Direction == Buy && m.NoBuy {
		return Quote{Outcome: OutcomeRefused, Reason: ReasonPairDisabled}
	}
	b := v.book(ctx, m, req.Ref)
	if b.out != OutcomeOK {
		return Quote{Outcome: b.out, Reason: b.reason}
	}
	return priceOnBook(req, m, b.bids, b.asks)
}

func priceOnBook(req QuoteRequest, m *Market, bids, asks []level) Quote {
	assetUSD, ok1 := req.Ref.Price(req.Asset)
	counterUSD, ok2 := req.Ref.Price(m.Counter)
	if !ok1 || !ok2 {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	q := Quote{Outcome: OutcomeOK, Counter: m.Counter}
	if req.Direction == Buy {
		spend := req.AmountUSD / counterUSD
		got, filled := walkSpend(asks, spend)
		if !filled {
			return Quote{Outcome: OutcomeRefused, Reason: ReasonNoLiquidity}
		}
		q.InAmount, q.OutAmount = spend, got
		q.AddedFees = nil
		if !m.TakerUnknown {
			q.AddedFees = append(q.AddedFees, Fee{Component: "trading", USD: spend * m.TakerFee * counterUSD, Source: m.FeeSource})
		}
		q.FeesIncomplete = m.TakerUnknown
		if m.WithdrawUnknown {
			// Unknown is not zero: no withdrawal component is published.
			q.FeesIncomplete = true
		} else {
			// Fixed part plus any percentage part, on the coins bought.
			q.AddedFees = append(q.AddedFees, Fee{Component: "withdrawal", USD: (m.WithdrawFee + got*m.WithdrawPct) * assetUSD, Source: m.FeeSource})
		}
	} else {
		units := req.AmountUSD / assetUSD
		got, filled := walkSell(bids, units)
		if !filled {
			return Quote{Outcome: OutcomeRefused, Reason: ReasonNoLiquidity}
		}
		q.InAmount, q.OutAmount = units, got
		if m.TakerUnknown {
			q.FeesIncomplete = true
		} else {
			q.AddedFees = []Fee{{Component: "trading", USD: got * m.TakerFee * counterUSD, Source: m.FeeSource}}
		}
	}
	return q
}

// walkSpend buys with `spend` units of the counter-asset across the asks.
func walkSpend(asks []level, spend float64) (float64, bool) {
	got := 0.0
	for _, l := range asks {
		cost := l.P * l.Q
		if cost >= spend {
			return got + spend/l.P, true
		}
		got += l.Q
		spend -= cost
	}
	return got, false
}

// walkSell sells `units` of the asset into the bids.
func walkSell(bids []level, units float64) (float64, bool) {
	got := 0.0
	for _, l := range bids {
		if l.Q >= units {
			return got + units*l.P, true
		}
		got += l.Q * l.P
		units -= l.Q
	}
	return got, false
}

// Depth within 1% of the book's own mid, in USD, and the exact largest size
// under 100 bps of all-in cost on each side, by bisection on the book.
func (v *BookVenue) Depth(ctx context.Context, asset string, ref *RefSnapshot) (float64, float64, Outcome, string) {
	m := v.market(asset)
	if m == nil {
		return 0, 0, OutcomeNotListed, ReasonNotListed
	}
	b := v.book(ctx, m, ref)
	if b.out != OutcomeOK {
		v.clearMaxBook(asset)
		return 0, 0, b.out, b.reason
	}
	counterUSD, ok := ref.Price(m.Counter)
	if !ok {
		return 0, 0, OutcomeRefStale, ReasonRefStale
	}
	bidD, askD := depthWithin(b.bids, b.asks, 0.01)
	for _, dir := range []Direction{Buy, Sell} {
		if m.TakerUnknown || (dir == Buy && (m.NoBuy || m.WithdrawUnknown)) {
			// No all-in figure exists without the withdrawal fee.
			routeMaxUnder1Pct.DeleteLabelValues(v.slug, string(CohortAccount), asset, string(dir), "book")
			continue
		}
		maxUSD := maxUnder(func(usd float64) (float64, bool) {
			req := QuoteRequest{Asset: asset, Direction: dir, AmountUSD: usd, Ref: ref}
			q := priceOnBook(req, m, b.bids, b.asks)
			if q.Outcome != OutcomeOK {
				return 0, false
			}
			c, err := computeCost(req, q)
			return c.Bps, err == nil
		})
		routeMaxUnder1Pct.WithLabelValues(v.slug, string(CohortAccount), asset, string(dir), "book").Set(maxUSD)
	}
	return bidD * counterUSD, askD * counterUSD, OutcomeOK, ""
}

// depthWithin sums counter-asset notional resting within pct of mid.
func depthWithin(bids, asks []level, pct float64) (float64, float64) {
	mid := (bids[0].P + asks[0].P) / 2
	var bd, ad float64
	for _, l := range bids {
		if l.P < mid*(1-pct) {
			break
		}
		bd += l.P * l.Q
	}
	for _, l := range asks {
		if l.P > mid*(1+pct) {
			break
		}
		ad += l.P * l.Q
	}
	return bd, ad
}

// maxUnder finds the largest USD size whose cost stays under 100 bps,
// between $1 and $10M. Fixed fees make tiny sizes expensive, so the search
// starts from the smallest size that is under the threshold, if any.
func maxUnder(costAt func(float64) (float64, bool)) float64 {
	lo := 0.0
	for _, s := range []float64{10, 25, 100, 1000, 10000} {
		if c, ok := costAt(s); ok && c < 100 {
			lo = s
			break
		}
	}
	if lo == 0 {
		return 0
	}
	hi := 1e7
	if c, ok := costAt(hi); ok && c < 100 {
		return hi
	}
	for i := 0; i < 40 && hi-lo > 1; i++ {
		mid := math.Sqrt(lo * hi)
		if c, ok := costAt(mid); ok && c < 100 {
			lo = mid
		} else {
			hi = mid
		}
	}
	return math.Floor(lo)
}

// --- parsing helpers shared by the venue adapters ---

func num(v any) (float64, error) {
	switch t := v.(type) {
	case string:
		return strconv.ParseFloat(t, 64)
	case float64:
		return t, nil
	case json.Number:
		return t.Float64()
	}
	return 0, errors.New("not a number")
}

// pairs parses [[price, qty, ...], ...] with string or numeric fields.
func pairs(raw []json.RawMessage) ([]level, error) {
	out := make([]level, 0, len(raw))
	for _, r := range raw {
		var row []any
		if err := json.Unmarshal(r, &row); err != nil || len(row) < 2 {
			return nil, errors.New("bad level")
		}
		p, e1 := num(row[0])
		q, e2 := num(row[1])
		if e1 != nil || e2 != nil {
			return nil, errors.New("bad level")
		}
		out = append(out, level{p, q})
	}
	return out, nil
}

func sortBook(bids, asks []level) ([]level, []level) {
	sort.Slice(bids, func(i, j int) bool { return bids[i].P > bids[j].P })
	sort.Slice(asks, func(i, j int) bool { return asks[i].P < asks[j].P })
	return bids, asks
}

func twoSides(b, a []json.RawMessage) ([]level, []level, Outcome, string) {
	bids, e1 := pairs(b)
	asks, e2 := pairs(a)
	if e1 != nil || e2 != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	bids, asks = sortBook(bids, asks)
	return bids, asks, OutcomeOK, ""
}

func (v *BookVenue) ShieldedPayout(asset string) (bool, bool) {
	m := v.market(asset)
	if m == nil || m.ShieldedWithdraw == "" {
		return false, false
	}
	return m.ShieldedWithdraw == "yes", true
}

func (v *BookVenue) clearMaxBook(asset string) {
	for _, d := range []Direction{Buy, Sell} {
		routeMaxUnder1Pct.DeleteLabelValues(v.slug, string(CohortAccount), asset, string(d), "book")
	}
}

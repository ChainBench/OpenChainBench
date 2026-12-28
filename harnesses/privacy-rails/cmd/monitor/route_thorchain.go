package main

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"strings"
	"sync"
	"time"
)

// THORChain: decentralized AMM with TSS vaults, no account. ZEC is a live
// pool; Monero is not open yet and is tracked step by step (thorXmrSteps).
//
// Endpoint: the Liquify gateway is the only public THORNode that answered
// on 2026-12-24 (ninerealms does not resolve, thorchain.liquify.com times
// out, thorswap is behind a Cloudflare challenge). 50,000 requests per day
// per IP; this route spends about 300.
//
// Counter-asset: USDC on Ethereum. BTC.BTC was refused on 2026-12-24
// ("trading is halted"), and a halted counter would measure Bitcoin, not
// Zcash.
//
// Fees: the quote's expected_amount_out is net of the outbound fee, the
// liquidity fee and slippage (affiliate 0, none sent). Not included: the
// user's own inbound transaction, excluded on every route alike.
//
// Destinations: THORNode's IsValidZECAddress accepts only t1, t3 and tex1
// (common/address.go, v3.22). A shielded destination is refused at quote
// time; the address probe measures that rather than assuming it.

const (
	thorBase = "https://gateway.liquify.com/chain/thorchain_api"
	thorUSDC = "ETH.USDC-0XA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48"
)

type THORChain struct{}

func (*THORChain) Slug() string          { return "thorchain" }
func (*THORChain) Cohort() Cohort        { return CohortNoAccount }
func (*THORChain) Budget() time.Duration { return 1500 * time.Millisecond }
func (*THORChain) Cells() []Cell {
	return []Cell{{"ZEC", Buy}, {"ZEC", Sell}, {"XMR", Buy}, {"XMR", Sell}}
}

type thorQuote struct {
	ExpectedOut string `json:"expected_amount_out"`
	Fees        struct {
		Outbound  string `json:"outbound"`
		Liquidity string `json:"liquidity"`
		Affiliate string `json:"affiliate"`
	} `json:"fees"`
	TotalSwapSeconds float64 `json:"total_swap_seconds"`
	Code             int     `json:"code"`
	Message          string  `json:"message"`
	Error            string  `json:"error"`
}

// thorReason maps THORNode / Mayanode error text onto the bounded vocabulary.
func thorReason(msg string) (Outcome, string) {
	m := strings.ToLower(msg)
	switch {
	case strings.Contains(m, "pool") && (strings.Contains(m, "doesn't exist") || strings.Contains(m, "does not exist")),
		strings.Contains(m, "pool") && strings.Contains(m, "not found"):
		return OutcomeNotListed, ReasonNotListed
	case strings.Contains(m, "halted"), strings.Contains(m, "paused"):
		return OutcomeRefused, ReasonHalted
	case strings.Contains(m, "destination"), strings.Contains(m, "address"):
		return OutcomeRefused, ReasonBadAddress
	case strings.Contains(m, "dust"), strings.Contains(m, "less than"), strings.Contains(m, "minimum"),
		strings.Contains(m, "not enough asset to pay for fees"):
		return OutcomeRefused, ReasonBelowMin
	case strings.Contains(m, "liquidity"), strings.Contains(m, "slip"):
		return OutcomeRefused, ReasonNoLiquidity
	}
	return OutcomeRefused, ReasonOther
}

func thorAssets(asset string) string {
	if asset == "XMR" {
		return "XMR.XMR"
	}
	return "ZEC.ZEC"
}

// thorLikeQuote serves THORChain and Maya, which share the quote API shape.
// Amounts are 1e8 base units for every asset.
func thorLikeQuote(ctx context.Context, base, prefix, counterAsset, counterSym string, req QuoteRequest, destination string) Quote {
	// A pool that does not exist is its own state. Ask the pool endpoint
	// first, because the quote endpoint validates the destination before
	// the pool and would report a missing pool as an address refusal.
	if out, why, ok := poolState(ctx, base, prefix, thorAssets(req.Asset)); !ok {
		return Quote{Outcome: out, Reason: why}
	}
	return thorLikeQuoteRaw(ctx, base, prefix, counterAsset, counterSym, req, destination)
}

// thorLikeQuoteRaw sends the quote without the pool pre-check. The address
// probes use it: their evidence must come from the node's answer to THIS
// address, never from a cached pool status.
func thorLikeQuoteRaw(ctx context.Context, base, prefix, counterAsset, counterSym string, req QuoteRequest, destination string) Quote {
	from, to := counterAsset, thorAssets(req.Asset)
	units, ok := sizeIn(req, counterSym)
	if req.Direction == Sell {
		from, to = to, from
		units, ok = sizeIn(req, req.Asset)
	}
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	q := url.Values{}
	q.Set("from_asset", from)
	q.Set("to_asset", to)
	q.Set("amount", fmt.Sprintf("%d", int64(math.Round(units*1e8))))
	if destination != "" {
		q.Set("destination", destination)
	}
	return parseThorQuote(doJSON(ctx, "GET", base+"/"+prefix+"/quote/swap?"+q.Encode(), nil, nil), units, counterSym)
}

// parseThorQuote reads a THORNode / Mayanode quote. Amounts are 1e8 units.
func parseThorQuote(r HTTPResult, units float64, counterSym string) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason} // transport: outage or rate limit
	}
	var body thorQuote
	if decode(r, &body) != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	// THORNode refuses with 4xx + message; Mayanode with 200 + error.
	if msg := body.Message + body.Error; msg != "" || r.Status >= 400 {
		o, why := thorReason(msg)
		return Quote{Outcome: o, Reason: why}
	}
	var out float64
	if _, err := fmt.Sscan(body.ExpectedOut, &out); err != nil || out <= 0 {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	res := Quote{Outcome: OutcomeOK, Counter: counterSym, InAmount: units, OutAmount: out / 1e8}
	if body.TotalSwapSeconds > 0 {
		res.AnnouncedS, res.HasAnnounce = body.TotalSwapSeconds, true
	}
	return res
}

func (t *THORChain) Quote(ctx context.Context, req QuoteRequest) Quote {
	// No destination on the price probe: a ZEC buy to the Orchard-only
	// address is refused at quote time, which is the address probe's
	// finding, not a price. The price is the transparent-delivery price.
	return thorLikeQuote(ctx, thorBase, "thorchain", thorUSDC, "USDC", req, "")
}

// AcceptsZecAddress asks for a small USDC -> ZEC quote paying the address.
func (t *THORChain) AcceptsZecAddress(ctx context.Context, address string, ref *RefSnapshot) (bool, Outcome, string) {
	q := thorLikeQuoteRaw(ctx, thorBase, "thorchain", thorUSDC, "USDC",
		QuoteRequest{Asset: "ZEC", Direction: Buy, AmountUSD: 100, Ref: ref}, address)
	switch {
	case q.Outcome == OutcomeOK:
		return true, OutcomeOK, ""
	case q.Outcome == OutcomeRefused && q.Reason == ReasonBadAddress:
		return false, OutcomeOK, ReasonBadAddress
	}
	return false, q.Outcome, q.Reason
}

// thorXmrSteps publishes the Monero opening checklist. Before every step is
// done, the bench shows a status, never a price.
func thorXmrSteps(ctx context.Context, _ *RefSnapshot) {
	get := func(path string, v any) bool {
		r := doJSON(ctx, "GET", thorBase+path, nil, nil)
		if r.Outcome != "" {
			return false
		}
		return json.Unmarshal(r.Body, v) == nil
	}
	set := func(step string, known, done bool) {
		if known {
			thorXmrStep.WithLabelValues(step).Set(boolGauge(done))
		} else {
			thorXmrStep.DeleteLabelValues(step)
		}
	}
	var mimir map[string]int64
	okM := get("/thorchain/mimir", &mimir)
	set("vault_vote_passed", okM, mimir["ENABLEMONOVAULTKEYGEN"] == 1)
	set("churn_resumed", okM, mimir["HALTCHURNING"] == 0)
	set("halts_lifted", okM, mimir["HALTXMRCHAIN"] == 0 && mimir["HALTSCANNERXMR"] == 0 &&
		mimir["HALTXMRTRADING"] == 0 && mimir["HALTSIGNINGXMR"] == 0)
	var network map[string]any
	okN := get("/thorchain/network", &network)
	ready, _ := network["xmr_active_vault_ready"].(bool)
	set("vault_created", okN, ready)
	var inbound []struct {
		Chain   string `json:"chain"`
		Address string `json:"address"`
		Halted  bool   `json:"halted"`
	}
	okI := get("/thorchain/inbound_addresses", &inbound)
	pub := false
	for _, c := range inbound {
		if c.Chain == "XMR" && c.Address != "" {
			pub = true
		}
	}
	set("inbound_address_published", okI, pub)
	var pools []struct {
		Asset  string `json:"asset"`
		Status string `json:"status"`
	}
	okP := get("/thorchain/pools", &pools)
	open := false
	for _, p := range pools {
		if p.Asset == "XMR.XMR" && p.Status == "Available" {
			open = true
		}
	}
	set("pool_available", okP, open)
}

type poolEntry struct {
	at      time.Time
	out     Outcome
	why     string
	present bool
}

var (
	poolCache   = map[string]poolEntry{}
	poolCacheMu sync.Mutex
)

// poolState reports whether the pool exists and is Available. Cached for two
// minutes so a cycle asks once per (node, pool).
func poolState(ctx context.Context, base, prefix, pool string) (Outcome, string, bool) {
	key := base + pool
	poolCacheMu.Lock()
	e, hit := poolCache[key]
	poolCacheMu.Unlock()
	if hit && time.Since(e.at) < 2*time.Minute {
		return e.out, e.why, e.present
	}
	r := doJSON(ctx, "GET", base+"/"+prefix+"/pool/"+pool, nil, nil)
	e = poolEntry{at: time.Now()}
	var body struct {
		Status  string `json:"status"`
		Message string `json:"message"`
		Error   string `json:"error"`
	}
	switch {
	case r.Outcome != "":
		e.out, e.why = r.Outcome, r.Reason
	case decode(r, &body) != nil:
		if r.Status == 404 {
			e.out, e.why = OutcomeNotListed, ReasonNotListed
		} else {
			e.out, e.why = OutcomeOutage, ReasonBadBody
		}
	case r.Status == 404 || r.Status == 400 || body.Message != "" || body.Error != "":
		e.out, e.why = OutcomeNotListed, ReasonNotListed
	case body.Status != "Available":
		e.out, e.why = OutcomeRefused, ReasonHalted
	default:
		e.present = true
	}
	poolCacheMu.Lock()
	poolCache[key] = e
	poolCacheMu.Unlock()
	return e.out, e.why, e.present
}

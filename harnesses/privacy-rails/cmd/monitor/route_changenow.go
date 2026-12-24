package main

import (
	"context"
	"fmt"
	"net/url"
	"strings"
	"sync"
	"time"
)

// ChangeNOW: instant exchange, guest orders without an account outside the
// EU; its terms make KYC mandatory for EU residents (read 2026-12-24), which
// the bench shows as a column rather than as a cohort change.
//
// Quote: the legacy v1 GET /exchange-amount/{amount}/{from}_{to} answers
// without a key (v2 and fixed-rate need one). It is undocumented as public,
// so the methodology flags it for re-checking. The estimate is all-in.
// It returns an estimate even below the pair's minimum, so the minimum is
// read from /min-amount and enforced here: a below-minimum estimate is a
// refusal, not a price.
//
// Address probe: GET /v2/validate/address, keyless. On 2026-12-24 it
// rejected a u1 address and accepted a t-address.
//
// Incident: 2026-10-15, customer emails and transaction details exposed,
// funds not at risk (methodology has the source).

const changenowBase = "https://api.changenow.io"

type ChangeNOW struct {
	mu   sync.Mutex
	mins map[string]minEntry
}

type minEntry struct {
	at  time.Time
	min float64
}

func (*ChangeNOW) Slug() string          { return "changenow" }
func (*ChangeNOW) Cohort() Cohort        { return CohortNoAccount }
func (*ChangeNOW) Budget() time.Duration { return 2 * time.Second }
func (*ChangeNOW) Cells() []Cell {
	return []Cell{{"XMR", Buy}, {"XMR", Sell}, {"ZEC", Buy}, {"ZEC", Sell}}
}

func (c *ChangeNOW) minAmount(ctx context.Context, pair string) (float64, Outcome, string) {
	c.mu.Lock()
	if c.mins == nil {
		c.mins = map[string]minEntry{}
	}
	e, ok := c.mins[pair]
	c.mu.Unlock()
	if ok && time.Since(e.at) < time.Hour {
		return e.min, OutcomeOK, ""
	}
	r := doJSON(ctx, "GET", changenowBase+"/v1/min-amount/"+pair, nil, nil)
	if r.Outcome != "" {
		return 0, r.Outcome, r.Reason
	}
	var body struct {
		MinAmount float64 `json:"minAmount"`
		Error     string  `json:"error"`
	}
	if decode(r, &body) != nil {
		return 0, OutcomeOutage, ReasonBadBody
	}
	if r.Status >= 400 || body.Error != "" {
		if strings.Contains(strings.ToLower(body.Error), "pair") {
			return 0, OutcomeNotListed, ReasonNotListed
		}
		return 0, OutcomeRefused, instantReason(body.Error)
	}
	c.mu.Lock()
	c.mins[pair] = minEntry{at: time.Now(), min: body.MinAmount}
	c.mu.Unlock()
	return body.MinAmount, OutcomeOK, ""
}

func (c *ChangeNOW) Quote(ctx context.Context, req QuoteRequest) Quote {
	a := strings.ToLower(req.Asset)
	pair, unit := "btc_"+a, "BTC"
	if req.Direction == Sell {
		pair, unit = a+"_btc", req.Asset
	}
	amt, ok := sizeIn(req, unit)
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	min, out, why := c.minAmount(ctx, pair)
	if out != OutcomeOK {
		return Quote{Outcome: out, Reason: why}
	}
	if amt < min {
		return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
	}
	r := doJSON(ctx, "GET", fmt.Sprintf("%s/v1/exchange-amount/%s/%s", changenowBase, strconvF(amt), pair), nil, nil)
	return parseChangeNOW(r, amt)
}

func parseChangeNOW(r HTTPResult, amt float64) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason}
	}
	var body struct {
		Estimated float64 `json:"estimatedAmount"`
		Speed     string  `json:"transactionSpeedForecast"`
		Error     string  `json:"error"`
		Message   string  `json:"message"`
	}
	if decode(r, &body) != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	if r.Status >= 400 || body.Error != "" {
		if strings.Contains(strings.ToLower(body.Error+body.Message), "pair") {
			return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
		}
		return Quote{Outcome: OutcomeRefused, Reason: instantReason(body.Error + " " + body.Message)}
	}
	if body.Estimated <= 0 {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	q := Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: amt, OutAmount: body.Estimated}
	// "1-15" is minutes; the upper end is the announced bound.
	var lo, hi float64
	if n, _ := fmt.Sscanf(body.Speed, "%g-%g", &lo, &hi); n == 2 && hi > 0 {
		q.AnnouncedS, q.HasAnnounce = hi*60, true
	}
	return q
}

func (c *ChangeNOW) AcceptsZecAddress(ctx context.Context, address string, _ *RefSnapshot) (bool, Outcome, string) {
	r := doJSON(ctx, "GET", changenowBase+"/v2/validate/address?currency=zec&address="+url.QueryEscape(address), nil, nil)
	return parseValidate(r, "result")
}

func strconvF(v float64) string {
	return strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.8f", v), "0"), ".")
}

// instantReason maps instant-exchange error text onto the bounded reasons.
func instantReason(msg string) string {
	m := strings.ToLower(msg)
	switch {
	case strings.Contains(m, "min"):
		return ReasonBelowMin
	case strings.Contains(m, "max"):
		return ReasonAboveMax
	case strings.Contains(m, "not available") || strings.Contains(m, "pair") || strings.Contains(m, "not supported"):
		return ReasonPairDisabled
	case strings.Contains(m, "address"):
		return ReasonBadAddress
	case strings.Contains(m, "liquidity"):
		return ReasonNoLiquidity
	}
	return ReasonOther
}

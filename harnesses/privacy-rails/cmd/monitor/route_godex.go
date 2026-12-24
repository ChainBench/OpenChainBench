package main

import (
	"context"
	"strconv"
	"time"
)

// Godex: instant exchange, no account, keyless fixed-rate quote
// (POST /api/v1/info returns a rate_uuid and expiry, no deposit address).
// Below its minimum it answers HTTP 200 with amount "0": a refusal, never
// a zero. It returns a separate withdrawal_fee and its docs do not say
// whether `amount` is already net of it, so its costs are published as
// fees-incomplete (not ranked) until Godex confirms.
//
// ZEC payouts: its address check is transparent only (`^(t...)`), so it is
// never ranked for a shielded buy.

const godexInfo = "https://api.godex.io/api/v1/info"

type Godex struct{}

func (*Godex) Slug() string          { return "godex" }
func (*Godex) Cohort() Cohort        { return CohortNoAccount }
func (*Godex) Budget() time.Duration { return 2 * time.Second }
func (*Godex) Cells() []Cell {
	return []Cell{{"XMR", Buy}, {"XMR", Sell}, {"ZEC", Buy}, {"ZEC", Sell}}
}

// ShieldedPayout: documented transparent-only address rule.
func (*Godex) ShieldedPayout(string) (bool, bool) { return false, true }

func (g *Godex) Quote(ctx context.Context, req QuoteRequest) Quote {
	from, to, unit := "BTC", req.Asset, "BTC"
	if req.Direction == Sell {
		from, to, unit = req.Asset, "BTC", req.Asset
	}
	amt, ok := sizeIn(req, unit)
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	r := doJSON(ctx, "POST", godexInfo, map[string]any{"from": from, "to": to, "amount": round8(amt)}, nil)
	return parseGodex(r, amt)
}

func parseGodex(r HTTPResult, amt float64) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason}
	}
	var body struct {
		Amount string `json:"amount"`
		Min    string `json:"min_amount"`
		Max    string `json:"max_amount"`
		Error  string `json:"error"`
	}
	if decode(r, &body) != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	if r.Status >= 400 || body.Error != "" {
		return Quote{Outcome: OutcomeRefused, Reason: instantReason(body.Error)}
	}
	out, err := strconv.ParseFloat(body.Amount, 64)
	if err != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	if out <= 0 {
		min, _ := strconv.ParseFloat(body.Min, 64)
		max, _ := strconv.ParseFloat(body.Max, 64)
		switch {
		case min > 0 && amt < min:
			return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
		case max > 0 && amt > max:
			return Quote{Outcome: OutcomeRefused, Reason: ReasonAboveMax}
		}
		return Quote{Outcome: OutcomeRefused, Reason: ReasonOther}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: amt, OutAmount: out, FeesIncomplete: true}
}

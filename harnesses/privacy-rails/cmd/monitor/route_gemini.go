package main

import (
	"context"
	"encoding/json"
	"time"
)

// Gemini: account cohort, ZEC only (no XMR market). It matters to bench 321
// for one reason: it is the only exchange in the 2026-12-24 survey that
// withdraws ZEC to shielded addresses (Orchard / unified), and it has
// accepted shielded deposits since 2026-11-24 (gemini.com/blog/shielded-
// zcash-deposits-are-now-available-on-gemini). That is a documented fact,
// not a probe: Gemini has no public address-validation endpoint.
//
// Taker fee 1.20% at the $0 tier (gemini.com/fees/api-fee-schedule, read
// 2026-12-24). The ZEC withdrawal fee is not stated on any public page or
// API we could read, so buys are flagged fees-incomplete, not guessed.
func newGemini() *BookVenue {
	return &BookVenue{slug: "gemini", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", ShieldedWithdraw: "yes", // gemini.com/blog/shielded-zcash-deposits-are-now-available-on-gemini (2026-11-24)
			Counter: "USD", TakerFee: 0.012, WithdrawUnknown: true,
			FeeSource: "gemini.com/fees/api-fee-schedule (1.20% taker at $0 tier), read 2026-12-24; ZEC withdrawal fee unpublished",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseGemini(doJSON(ctx, "GET", "https://api.gemini.com/v1/book/zecusd?limit_bids=0&limit_asks=0", nil, nil))
			}},
	}}
}

func parseGemini(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Bids   []struct{ Price, Amount string } `json:"bids"`
		Asks   []struct{ Price, Amount string } `json:"asks"`
		Reason string                           `json:"reason"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Reason == "InvalidSymbol" {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	conv := func(in []struct{ Price, Amount string }) ([]level, error) {
		raw := make([]json.RawMessage, 0, len(in))
		for _, l := range in {
			b, _ := json.Marshal([]string{l.Price, l.Amount})
			raw = append(raw, b)
		}
		return pairs(raw)
	}
	bids, e1 := conv(body.Bids)
	asks, e2 := conv(body.Asks)
	if e1 != nil || e2 != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	bids, asks = sortBook(bids, asks)
	return bids, asks, OutcomeOK, ""
}

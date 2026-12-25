package main

import (
	"context"
	"encoding/json"
	"time"
)

// Gate: public order book, ZEC only (no XMR market). Taker fee 0.2% from
// its currency_pairs API; the withdrawal fee needs a key.
func newGate() *BookVenue {
	return &BookVenue{slug: "gate", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0.002, WithdrawFee: 0, WithdrawUnknown: true,
			FeeSource: "Gate API /spot/currency_pairs fee 0.2, 2026-12-24; ZEC withdrawal fee needs a key",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseGate(doJSON(ctx, "GET", "https://api.gateio.ws/api/v4/spot/order_book?currency_pair=ZEC_USDT&limit=1000", nil, nil))
			}},
	}}
}

func parseGate(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Bids  []json.RawMessage `json:"bids"`
		Asks  []json.RawMessage `json:"asks"`
		Label string            `json:"label"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Label == "INVALID_CURRENCY" || body.Label == "INVALID_CURRENCY_PAIR" {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Bids, body.Asks)
}

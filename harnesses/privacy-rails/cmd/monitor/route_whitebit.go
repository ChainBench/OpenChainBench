package main

import (
	"context"
	"encoding/json"
	"time"
)

// whitebit: public order book, account cohort. Fees below were read on
// 2026-12-24 from the source named on each market; see
// docs/methodology/privacy-routes.md.
func newWhitebit() *BookVenue {
	return &BookVenue{slug: "whitebit", budget: 2 * time.Second, markets: []Market{
		{Asset: "XMR", Counter: "USDT", TakerFee: 0.001, WithdrawFee: 0.0014, WithdrawPct: 0.001, NoBuy: false,
			FeeSource: "WhiteBIT API /api/v4/public/markets takerFee 0.1%; /api/v4/public/fee XMR 0.0014 fixed + 0.1% flex (read as 0.1% of the amount withdrawn), read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseWhitebit(doJSON(ctx, "GET", "https://whitebit.com/api/v4/public/orderbook/XMR_USDT?limit=100", nil, nil))
			}},
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0.001, WithdrawFee: 0.00066, NoBuy: false,
			FeeSource: "WhiteBIT API /api/v4/public/markets takerFee 0.1%; /api/v4/public/fee ZEC 0.00066, read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseWhitebit(doJSON(ctx, "GET", "https://whitebit.com/api/v4/public/orderbook/ZEC_USDT?limit=100", nil, nil))
			}},
	}}
}

func parseWhitebit(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Bids    []json.RawMessage `json:"bids"`
		Asks    []json.RawMessage `json:"asks"`
		Message any               `json:"message"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if r.Status == 404 || (body.Message != nil && body.Bids == nil) {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Bids, body.Asks)
}

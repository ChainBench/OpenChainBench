package main

import (
	"context"
	"encoding/json"
	"time"
)

// hitbtc: public order book, account cohort. Fees below were read on
// 2026-12-24 from the source named on each market; see
// docs/methodology/privacy-routes.md.
func newHitbtc() *BookVenue {
	return &BookVenue{slug: "hitbtc", budget: 2 * time.Second, markets: []Market{
		{Asset: "XMR", Counter: "USDT", TakerFee: 0.0025, WithdrawFee: 0.02652, NoBuy: false,
			FeeSource: "HitBTC API /api/3/public/symbol take_rate 0.25%; /api/3/public/currency/XMR payout_fee 0.02652, read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseHitbtc(doJSON(ctx, "GET", "https://api.hitbtc.com/api/3/public/orderbook/XMRUSDT?depth=0", nil, nil))
			}},
		{Asset: "ZEC", ShieldedWithdraw: "no", // HitBTC API /api/3/public/currency/ZEC address regex ^t[13] (2026-12-24)
			Counter: "USDT", TakerFee: 0.0025, WithdrawFee: 0.01411, NoBuy: false,
			FeeSource: "HitBTC API /api/3/public/symbol take_rate 0.25%; /api/3/public/currency/ZEC payout_fee 0.01411, read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseHitbtc(doJSON(ctx, "GET", "https://api.hitbtc.com/api/3/public/orderbook/ZECUSDT?depth=0", nil, nil))
			}},
	}}
}

func parseHitbtc(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Bid   []json.RawMessage `json:"bid"`
		Ask   []json.RawMessage `json:"ask"`
		Error any               `json:"error"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Error != nil {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Bid, body.Ask)
}

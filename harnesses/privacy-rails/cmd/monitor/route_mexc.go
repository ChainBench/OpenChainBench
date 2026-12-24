package main

import (
	"context"
	"encoding/json"
	"time"
)

// MEXC: public depth, ZEC only (XMR delisted November 2026). Taker fee
// 0.05% from its exchangeInfo takerCommission; the ZEC withdrawal fee needs
// a key, so buys are fees-incomplete and sales are all-in.
func newMexc() *BookVenue {
	return &BookVenue{slug: "mexc", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0.0005, WithdrawFee: 0, WithdrawUnknown: true,
			FeeSource: "MEXC API exchangeInfo takerCommission 0.0005, 2026-12-24; ZEC withdrawal fee needs a key",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseMEXC(doJSON(ctx, "GET", "https://api.mexc.com/api/v3/depth?symbol=ZECUSDT&limit=5000", nil, nil))
			}},
	}}
}

func parseMEXC(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Bids []json.RawMessage `json:"bids"`
		Asks []json.RawMessage `json:"asks"`
		Code int               `json:"code"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Code == -1121 || r.Status == 400 {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Bids, body.Asks)
}

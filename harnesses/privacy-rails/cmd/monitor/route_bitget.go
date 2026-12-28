package main

import (
	"context"
	"encoding/json"
	"time"
)

// bitget: public order book, account cohort. Fees below were read on
// 2026-12-24 from the source named on each market; see
// docs/methodology/privacy-routes.md.
func newBitget() *BookVenue {
	return &BookVenue{slug: "bitget", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0.002, WithdrawFee: 0.0005, NoBuy: false,
			FeeSource: "Bitget API /api/v2/spot/public/symbols takerFeeRate 0.002; /api/v2/spot/public/coins ZEC 0.0005, read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseBitget(doJSON(ctx, "GET", "https://api.bitget.com/api/v2/spot/market/orderbook?symbol=ZECUSDT&limit=150", nil, nil))
			}},
	}}
}

func parseBitget(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Code string `json:"code"`
		Data struct {
			Bids []json.RawMessage `json:"bids"`
			Asks []json.RawMessage `json:"asks"`
		} `json:"data"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Code == "40034" {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	if body.Code != "00000" {
		return nil, nil, OutcomeRefused, ReasonOther
	}
	return twoSides(body.Data.Bids, body.Data.Asks)
}

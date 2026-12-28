package main

import (
	"context"
	"encoding/json"
	"time"
)

// binance: public order book, account cohort. Fees below were read on
// 2026-12-24 from the source named on each market; see
// docs/methodology/privacy-routes.md.
func newBinance() *BookVenue {
	return &BookVenue{slug: "binance", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0.001, WithdrawFee: 0.0005, NoBuy: false,
			FeeSource: "binance.com/en/fee/schedule (VIP 0, 0.10%); bapi getNetworkCoinAll ZEC 0.0005, read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseBinance(doJSON(ctx, "GET", "https://api.binance.com/api/v3/depth?symbol=ZECUSDT&limit=5000", nil, nil))
			}},
	}}
}

func parseBinance(r HTTPResult) ([]level, []level, Outcome, string) {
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
	if body.Code == -1121 {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Bids, body.Asks)
}

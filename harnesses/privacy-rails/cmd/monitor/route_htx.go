package main

import (
	"context"
	"encoding/json"
	"time"
)

// HTX: public depth (150 levels, step0). Taker fee: only third-party
// sources state 0.20% and HTX's own fee page was empty on 2026-12-24, so the
// cost is published as fees-incomplete. Withdrawal fees from its API.
func newHtx() *BookVenue {
	return &BookVenue{slug: "htx", budget: 2 * time.Second, markets: []Market{
		{Asset: "XMR", Counter: "USDT", TakerFee: 0, WithdrawFee: 0.002, TakerUnknown: true,
			FeeSource: "HTX API /v2/reference/currencies (XMR 0.002); taker fee unpublished on its own page, 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseHTX(doJSON(ctx, "GET", "https://api.huobi.pro/market/depth?symbol=xmrusdt&type=step0", nil, nil))
			}},
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0, WithdrawFee: 0.001, TakerUnknown: true,
			FeeSource: "HTX API /v2/reference/currencies (ZEC 0.001); taker fee unpublished on its own page, 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseHTX(doJSON(ctx, "GET", "https://api.huobi.pro/market/depth?symbol=zecusdt&type=step0", nil, nil))
			}},
	}}
}

func parseHTX(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Status string `json:"status"`
		Err    string `json:"err-code"`
		Tick   struct {
			Bids []json.RawMessage `json:"bids"`
			Asks []json.RawMessage `json:"asks"`
		} `json:"tick"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Status != "ok" {
		if body.Err == "invalid-parameter" || body.Err == "bad-request" {
			return nil, nil, OutcomeNotListed, ReasonNotListed
		}
		return nil, nil, OutcomeRefused, ReasonOther
	}
	return twoSides(body.Tick.Bids, body.Tick.Asks)
}

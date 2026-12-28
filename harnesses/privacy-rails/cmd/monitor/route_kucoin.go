package main

import (
	"context"
	"encoding/json"
	"time"
)

// KuCoin: public 100-level book, ZEC only (XMR delisted 2026-11-30). Its
// base taker fee was not shown on the page we could read, so costs are
// fees-incomplete. ZEC withdrawal 0.005 from its API, transparent only.
func newKucoin() *BookVenue {
	return &BookVenue{slug: "kucoin", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", ShieldedWithdraw: "no", // KuCoin API /currencies/ZEC address regex ^(t) (2026-12-24)
			Counter: "USDT", TakerFee: 0, WithdrawFee: 0.005, TakerUnknown: true,
			FeeSource: "KuCoin API /currencies/ZEC (withdrawal 0.005), 2026-12-24; taker fee not shown",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseKuCoin(doJSON(ctx, "GET", "https://api.kucoin.com/api/v1/market/orderbook/level2_100?symbol=ZEC-USDT", nil, nil))
			}},
	}}
}

func parseKuCoin(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Code string `json:"code"`
		Data *struct {
			Bids []json.RawMessage `json:"bids"`
			Asks []json.RawMessage `json:"asks"`
		} `json:"data"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Code != "200000" {
		return nil, nil, OutcomeRefused, ReasonOther
	}
	if body.Data == nil || body.Data.Bids == nil {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Data.Bids, body.Data.Asks)
}

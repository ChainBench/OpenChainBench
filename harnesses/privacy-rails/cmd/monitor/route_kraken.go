package main

import (
	"context"
	"encoding/json"
	"strings"
	"time"
)

// kraken: public order book, account cohort. Fees below were read on
// 2026-12-24 from the source named on each market; see
// docs/methodology/privacy-routes.md.
func newKraken() *BookVenue {
	return &BookVenue{slug: "kraken", budget: 2 * time.Second, markets: []Market{
		{Asset: "XMR", Counter: "USD", TakerFee: 0.008, WithdrawFee: 0.0027, NoBuy: false,
			FeeSource: "kraken.com/pro/fees ($0 tier, 0.80% taker); support.kraken.com/articles/360000767986 (XMR 0.0027), read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseKraken(doJSON(ctx, "GET", "https://api.kraken.com/0/public/Depth?pair=XMRUSD&count=500", nil, nil))
			}},
		{Asset: "ZEC", ShieldedWithdraw: "no", // support.kraken.com/articles/360001474826 (z-addresses not supported, updated 2026-12-15)
			Counter: "USD", TakerFee: 0.008, WithdrawFee: 0.001, NoBuy: false,
			FeeSource: "kraken.com/pro/fees ($0 tier, 0.80% taker); support.kraken.com/articles/360000767986 (ZEC 0.001), read 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseKraken(doJSON(ctx, "GET", "https://api.kraken.com/0/public/Depth?pair=ZECUSD&count=500", nil, nil))
			}},
	}}
}

func parseKraken(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Error  []string `json:"error"`
		Result map[string]struct {
			Bids []json.RawMessage `json:"bids"`
			Asks []json.RawMessage `json:"asks"`
		} `json:"result"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if len(body.Result) == 0 {
		if len(body.Error) > 0 && strings.Contains(strings.Join(body.Error, " "), "Unknown asset pair") {
			return nil, nil, OutcomeNotListed, ReasonNotListed
		}
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	for _, v := range body.Result {
		bids, e1 := pairs(v.Bids)
		asks, e2 := pairs(v.Asks)
		if e1 != nil || e2 != nil {
			return nil, nil, OutcomeOutage, ReasonBadBody
		}
		bids, asks = sortBook(bids, asks)
		return bids, asks, OutcomeOK, ""
	}
	return nil, nil, OutcomeOutage, ReasonBadBody
}

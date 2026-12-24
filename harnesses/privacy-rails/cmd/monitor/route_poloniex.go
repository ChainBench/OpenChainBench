package main

import (
	"context"
	"encoding/json"
	"time"
)

// Poloniex: public book, XMR and ZEC against USDT. Its fees page answered
// 404 on 2026-12-24, so costs are fees-incomplete. Withdrawal fees from its
// API (ZEC reads 0, flagged in the methodology for a manual check).
func newPoloniex() *BookVenue {
	return &BookVenue{slug: "poloniex", budget: 2 * time.Second, markets: []Market{
		{Asset: "XMR", Counter: "USDT", TakerFee: 0, WithdrawFee: 0.0001, TakerUnknown: true,
			FeeSource: "Poloniex API /currencies (XMR 0.0001), 2026-12-24; fees page 404",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parsePoloniex(doJSON(ctx, "GET", "https://api.poloniex.com/markets/XMR_USDT/orderBook?limit=150", nil, nil))
			}},
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0, WithdrawFee: 0, TakerUnknown: true, WithdrawUnknown: true,
			FeeSource: "Poloniex API /currencies (ZEC 0, to check by hand), 2026-12-24; fees page 404",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parsePoloniex(doJSON(ctx, "GET", "https://api.poloniex.com/markets/ZEC_USDT/orderBook?limit=150", nil, nil))
			}},
	}}
}

func parsePoloniex(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	// Flat arrays: ["price","qty","price","qty",...].
	var body struct {
		Bids []string `json:"bids"`
		Asks []string `json:"asks"`
		Code int      `json:"code"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Code != 0 {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	flat := func(xs []string) ([]level, error) {
		var out []level
		for i := 0; i+1 < len(xs); i += 2 {
			raw, _ := json.Marshal([]string{xs[i], xs[i+1]})
			l, err := pairs([]json.RawMessage{raw})
			if err != nil {
				return nil, err
			}
			out = append(out, l...)
		}
		return out, nil
	}
	bids, e1 := flat(body.Bids)
	asks, e2 := flat(body.Asks)
	if e1 != nil || e2 != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	bids, asks = sortBook(bids, asks)
	return bids, asks, OutcomeOK, ""
}

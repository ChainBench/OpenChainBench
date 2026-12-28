package main

import (
	"context"
	"encoding/json"
	"time"
)

// Coinbase Exchange: public level-2 book, ZEC only (no XMR). Its fee and
// ZEC withdrawal pages answered 403 on 2026-12-24, so costs are
// fees-incomplete. Withdrawals are transparent only (its Zcash page).
func newCoinbase() *BookVenue {
	return &BookVenue{slug: "coinbase", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", ShieldedWithdraw: "no", // coinbase.com/price/zcash: sends to transparent addresses only (2026-12-24)
			Counter: "USD", TakerFee: 0, WithdrawFee: 0, TakerUnknown: true, WithdrawUnknown: true,
			FeeSource: "Coinbase fee pages unreachable (403) on 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseCoinbase(doJSON(ctx, "GET", "https://api.exchange.coinbase.com/products/ZEC-USD/book?level=2", nil, nil))
			}},
	}}
}

func parseCoinbase(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Bids    []json.RawMessage `json:"bids"`
		Asks    []json.RawMessage `json:"asks"`
		Message string            `json:"message"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if r.Status == 404 || body.Message == "NotFound" {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	return twoSides(body.Bids, body.Asks)
}

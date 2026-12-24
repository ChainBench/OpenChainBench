package main

import (
	"context"
	"encoding/json"
	"time"
)

// OKX: public full book, ZEC only (no XMR instrument). Its fee pages did
// not render and /asset/currencies needs a key, so costs are fees-incomplete.
func newOkx() *BookVenue {
	return &BookVenue{slug: "okx", budget: 2 * time.Second, markets: []Market{
		{Asset: "ZEC", Counter: "USDT", TakerFee: 0, WithdrawFee: 0, TakerUnknown: true, WithdrawUnknown: true,
			FeeSource: "OKX fee pages did not render on 2026-12-24",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseOKX(doJSON(ctx, "GET", "https://www.okx.com/api/v5/market/books-full?instId=ZEC-USDT&sz=5000", nil, nil))
			}},
	}}
}

func parseOKX(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var body struct {
		Code string `json:"code"`
		Data []struct {
			Bids []json.RawMessage `json:"bids"`
			Asks []json.RawMessage `json:"asks"`
		} `json:"data"`
	}
	if decode(r, &body) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	if body.Code == "51001" {
		return nil, nil, OutcomeNotListed, ReasonNotListed
	}
	if body.Code != "0" || len(body.Data) == 0 {
		return nil, nil, OutcomeRefused, ReasonOther
	}
	return twoSides(body.Data[0].Bids, body.Data[0].Asks)
}

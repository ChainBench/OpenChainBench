package main

import (
	"context"
	"time"
)

// bitfinex: public order book, account cohort. Fees below were read on
// 2026-12-24 from the source named on each market; see
// docs/methodology/privacy-routes.md.
func newBitfinex() *BookVenue {
	return &BookVenue{slug: "bitfinex", budget: 2 * time.Second, markets: []Market{
		{Asset: "XMR", Counter: "USD", TakerFee: 0.0, WithdrawFee: 0.0001, NoBuy: false,
			FeeSource: "bitfinex.com/fees (0% taker, read 2026-12-24); API pub:map:currency:tx:fee (XMR 0.0001)",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseBitfinex(doJSON(ctx, "GET", "https://api-pub.bitfinex.com/v2/book/tXMRUSD/P0?len=250", nil, nil))
			}},
		{Asset: "ZEC", Counter: "USD", TakerFee: 0.0, WithdrawFee: 0.003, NoBuy: false,
			FeeSource: "bitfinex.com/fees (0% taker, read 2026-12-24); API pub:map:currency:tx:fee (ZEC 0.003)",
			Fetch: func(ctx context.Context) ([]level, []level, Outcome, string) {
				return parseBitfinex(doJSON(ctx, "GET", "https://api-pub.bitfinex.com/v2/book/tZECUSD/P0?len=250", nil, nil))
			}},
	}}
}

func parseBitfinex(r HTTPResult) ([]level, []level, Outcome, string) {
	if r.Outcome != "" {
		return nil, nil, r.Outcome, r.Reason
	}
	var rows [][]float64
	if decode(r, &rows) != nil {
		return nil, nil, OutcomeOutage, ReasonBadBody
	}
	var bids, asks []level
	for _, row := range rows {
		if len(row) < 3 {
			return nil, nil, OutcomeOutage, ReasonBadBody
		}
		// [price, count, amount]: amount > 0 is a bid, < 0 an ask.
		if row[2] > 0 {
			bids = append(bids, level{row[0], row[2]})
		} else {
			asks = append(asks, level{row[0], -row[2]})
		}
	}
	bids, asks = sortBook(bids, asks)
	return bids, asks, OutcomeOK, ""
}

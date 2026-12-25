package main

import (
	"context"
	"time"
)

// Maya Protocol: THORChain fork with ZEC and DASH pools, no account. On
// 2026-12-24 ZEC trading was halted (HALTZECTRADING=1) and there is no
// XMR pool, so this route mostly measures a refusal, which is the point:
// the day it reopens, the bench sees it.
//
// Maya answers refusals with HTTP 200 and an `error` field in the body, so
// the status code alone would read a halt as a success.
// Counter-asset: BTC, one of the two chains not halted on 2026-12-24.
// Maya's address code accepts unified addresses (common/address.go,
// isZECUnified), unlike THORChain's; the address probe measures it.

const mayaBase = "https://mayanode.mayachain.info"

type Maya struct{}

func (*Maya) Slug() string          { return "maya" }
func (*Maya) Cohort() Cohort        { return CohortNoAccount }
func (*Maya) Budget() time.Duration { return 1500 * time.Millisecond }
func (*Maya) Cells() []Cell         { return []Cell{{"ZEC", Buy}, {"ZEC", Sell}, {"XMR", Buy}, {"XMR", Sell}} }

func (m *Maya) Quote(ctx context.Context, req QuoteRequest) Quote {
	dest := ""
	if req.Direction == Buy {
		dest = req.Destination // Maya validates the destination before the pool
	} else {
		dest = req.RefundTo
		if req.Asset == "ZEC" {
			dest = "" // selling ZEC pays BTC; no BTC destination needed to price
		}
	}
	if req.Asset == "XMR" {
		dest = ""
	}
	return thorLikeQuote(ctx, mayaBase, "mayachain", "BTC.BTC", "BTC", req, dest)
}

func (m *Maya) AcceptsZecAddress(ctx context.Context, address string, ref *RefSnapshot) (bool, Outcome, string) {
	q := thorLikeQuoteRaw(ctx, mayaBase, "mayachain", "BTC.BTC", "BTC",
		QuoteRequest{Asset: "ZEC", Direction: Buy, AmountUSD: 100, Ref: ref}, address)
	switch {
	case q.Outcome == OutcomeOK:
		return true, OutcomeOK, ""
	case q.Outcome == OutcomeRefused && q.Reason == ReasonBadAddress:
		return false, OutcomeOK, ReasonBadAddress
	case q.Outcome == OutcomeRefused && q.Reason == ReasonHalted:
		// Validation runs before the halt check (measured 2026-12-24: a bad
		// address is refused as an address, a good one reaches the halt),
		// so reaching the halt means the address itself passed.
		return true, OutcomeOK, ReasonHalted
	}
	return false, q.Outcome, q.Reason
}

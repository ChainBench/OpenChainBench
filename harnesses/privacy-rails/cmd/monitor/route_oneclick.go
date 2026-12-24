package main

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"
)

// NEAR Intents through the 1Click API, no account. Quotes are always sent
// with dry:true, which returns no deposit address (checked 2026-12-24: HTTP
// 201, no depositAddress field), so nothing is ever created.
//
// DISABLED BY DEFAULT (ENABLE_ONECLICK=1 to run): the 1Click terms of
// service, updated 2026-12-09, say in 4.1(b) "not use the Services to build
// a competitive product, including for the purpose of benchmarking
// availability, performance, or functionality". Whether a public benchmark
// counts is a decision for the maintainer, not for this code.
//
// Fees: amountOut is all-in. Without a partner JWT, 1Click adds 25 bps to
// every quote (documented on its API keys and fees pages, not itemised in
// the response); with NEAR_1CLICK_JWT set that fee does not apply and the
// series would no longer be comparable with keyless history, so the
// key state is published as a label-free gauge.
//
// Privacy: the ZEC bridge (zcash-connector.bridge.near) hard-codes an
// all-zero outgoing viewing key (BRIDGE_OVK = [0u8; 32]), so anyone can
// decrypt the recipient, amount and memo of a shielded payout it makes. The
// bench publishes that as a visibility fact next to the route.

const (
	oneClickBase = "https://1click.chaindefuser.com"
	oneClickUSDC = "nep141:eth-0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48.omft.near"
	oneClickZEC  = "nep141:zec.omft.near"
)

type OneClick struct{ jwt, evm string }

func (*OneClick) Slug() string          { return "near-intents" }
func (*OneClick) Cohort() Cohort        { return CohortNoAccount }
func (*OneClick) Budget() time.Duration { return 1 * time.Second }
func (*OneClick) Cells() []Cell         { return []Cell{{"ZEC", Buy}, {"ZEC", Sell}} }

type oneClickResp struct {
	Quote struct {
		AmountIn     string  `json:"amountIn"`
		AmountOut    string  `json:"amountOut"`
		TimeEstimate float64 `json:"timeEstimate"`
	} `json:"quote"`
	Message string `json:"message"`
}

func (o *OneClick) call(ctx context.Context, origin, dest string, amount int64, recipient, refundTo string) (oneClickResp, HTTPResult) {
	body := map[string]any{
		"dry": true, "swapType": "EXACT_INPUT", "slippageTolerance": 100,
		"originAsset": origin, "depositType": "ORIGIN_CHAIN",
		"destinationAsset": dest, "amount": fmt.Sprintf("%d", amount),
		"refundTo": refundTo, "refundType": "ORIGIN_CHAIN",
		"recipient": recipient, "recipientType": "DESTINATION_CHAIN",
		"deadline": time.Now().Add(2 * time.Hour).UTC().Format("2006-01-02T15:04:05.000Z"),
	}
	var h map[string]string
	if o.jwt != "" {
		h = map[string]string{"Authorization": "Bearer " + o.jwt}
	}
	r := doJSON(ctx, "POST", oneClickBase+"/v0/quote", body, h)
	var resp oneClickResp
	if r.Outcome == "" {
		_ = decode(r, &resp)
	}
	return resp, r
}

func oneClickRefusal(msg string) string {
	m := strings.ToLower(msg)
	switch {
	case strings.Contains(m, "recipient") || strings.Contains(m, "refundto") || strings.Contains(m, "address"):
		return ReasonBadAddress
	case strings.Contains(m, "too low") || strings.Contains(m, "minimum") || strings.Contains(m, "small"):
		return ReasonBelowMin
	case strings.Contains(m, "no quote") || strings.Contains(m, "liquidity"):
		return ReasonNoLiquidity
	}
	return ReasonOther
}

func (o *OneClick) Quote(ctx context.Context, req QuoteRequest) Quote {
	if req.Asset != "ZEC" {
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	}
	var origin, dest, recipient, refund string
	var units float64
	var ok bool
	var inDec, outDec float64
	if req.Direction == Buy {
		origin, dest, recipient, refund = oneClickUSDC, oneClickZEC, req.Destination, o.evm
		units, ok = sizeIn(req, "USDC")
		inDec, outDec = 1e6, 1e8
	} else {
		origin, dest, recipient, refund = oneClickZEC, oneClickUSDC, o.evm, req.RefundTo
		units, ok = sizeIn(req, "ZEC")
		inDec, outDec = 1e8, 1e6
	}
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	resp, r := o.call(ctx, origin, dest, int64(math.Round(units*inDec)), recipient, refund)
	return parseOneClick(resp, r, units, outDec)
}

func parseOneClick(resp oneClickResp, r HTTPResult, units, outDec float64) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason}
	}
	if r.Status >= 400 {
		return Quote{Outcome: OutcomeRefused, Reason: oneClickRefusal(resp.Message)}
	}
	var out float64
	if _, err := fmt.Sscan(resp.Quote.AmountOut, &out); err != nil || out <= 0 {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	q := Quote{Outcome: OutcomeOK, Counter: "USDC", InAmount: units, OutAmount: out / outDec}
	if resp.Quote.TimeEstimate > 0 {
		q.AnnouncedS, q.HasAnnounce = resp.Quote.TimeEstimate, true
	}
	return q
}

func (o *OneClick) AcceptsZecAddress(ctx context.Context, address string, ref *RefSnapshot) (bool, Outcome, string) {
	units, ok := ref.Price("USDC")
	if !ok {
		return false, OutcomeRefStale, ReasonRefStale
	}
	resp, r := o.call(ctx, oneClickUSDC, oneClickZEC, int64(math.Round(100/units*1e6)), address, o.evm)
	switch {
	case r.Status == 200 || r.Status == 201:
		return true, OutcomeOK, ""
	case r.Status == 400 && oneClickRefusal(resp.Message) == ReasonBadAddress:
		return false, OutcomeOK, ReasonBadAddress
	case r.Outcome != "":
		return false, r.Outcome, r.Reason
	}
	return false, OutcomeRefused, oneClickRefusal(resp.Message)
}

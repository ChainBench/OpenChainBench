package main

import (
	"context"
	"fmt"
	"math"
	"strconv"
	"time"
)

// Wagyu: XMR swap service, no account, anonymous quotes (OpenAPI security
// `[{}]`), 60 quotes a minute. POST /v2/swaps/quote does not create an
// order (POST /v2/swaps does, and is never called). XMR only: Wagyu closed
// Zcash on 2026-11-21 and retired it on 2026-12-12 (its changelog).
//
// toAmount is net of its platform fee (2% buying XMR, feeBreakdown in the
// response). Its `delivery.windowsSeconds` is an optional privacy delay the
// user can choose, not a delivery estimate, so no announced time is
// published. On a sale Wagyu values XMR through its Hyperliquid book, which
// traded above the native mid on 2026-12-24; the cost against the shared
// reference can then be negative, and is published as read.
//
// Incident: 2026-11-20, the deployer key of its wrapped XMR1 token on
// Hyperliquid was stolen and about $13M of XMR1 sold; native XMR was not
// affected; operations resumed 2026-11-24 on a new token (methodology).

const (
	wagyuQuote  = "https://api.wagyu.xyz/v2/swaps/quote"
	wagyuBTCID  = 20000000000001
	wagyuXMRID  = 0
	piconeroXMR = 1e12
)

type Wagyu struct{}

func (*Wagyu) Slug() string          { return "wagyu" }
func (*Wagyu) Cohort() Cohort        { return CohortNoAccount }
func (*Wagyu) Budget() time.Duration { return 1500 * time.Millisecond }
func (*Wagyu) Cells() []Cell         { return []Cell{{"XMR", Buy}, {"XMR", Sell}} }

func (w *Wagyu) Quote(ctx context.Context, req QuoteRequest) Quote {
	if req.Asset != "XMR" {
		return Quote{Outcome: OutcomeNotListed, Reason: ReasonNotListed}
	}
	body := map[string]any{"fromChainId": wagyuBTCID, "toChainId": wagyuXMRID, "fromToken": "bitcoin", "toToken": "XMR"}
	unit, scaleIn, scaleOut := "BTC", 1e8, piconeroXMR
	if req.Direction == Sell {
		body = map[string]any{"fromChainId": wagyuXMRID, "toChainId": wagyuBTCID, "fromToken": "XMR", "toToken": "bitcoin"}
		unit, scaleIn, scaleOut = "XMR", piconeroXMR, 1e8
	}
	amt, ok := sizeIn(req, unit)
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	body["fromAmount"] = fmt.Sprintf("%d", int64(math.Round(amt*scaleIn)))
	return parseWagyu(doJSON(ctx, "POST", wagyuQuote, body, nil), amt, scaleOut)
}

func parseWagyu(r HTTPResult, amt, scaleOut float64) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason}
	}
	var body struct {
		ToAmount      string  `json:"toAmount"`
		MinDepositUSD float64 `json:"minDepositUsd"`
		FromAmountUSD string  `json:"fromAmountUsd"`
		Error         string  `json:"error"`
		Message       string  `json:"message"`
	}
	if decode(r, &body) != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	if r.Status >= 400 {
		return Quote{Outcome: OutcomeRefused, Reason: instantReason(body.Error + " " + body.Message)}
	}
	out, err := strconv.ParseFloat(body.ToAmount, 64)
	if err != nil || out <= 0 {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	// The docs say a quote under the minimum deposit is NOT refused: it is
	// priced, and the order would be. Enforce the minimum here.
	if usd, err := strconv.ParseFloat(body.FromAmountUSD, 64); err == nil && body.MinDepositUSD > 0 && usd < body.MinDepositUSD {
		return Quote{Outcome: OutcomeRefused, Reason: ReasonBelowMin}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: amt, OutAmount: out / scaleOut}
}

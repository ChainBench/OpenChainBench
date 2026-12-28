package main

import (
	"context"
	"net/url"
	"time"
)

// BitcoinVN: instant exchange with its own desk, no account for guest
// orders. The only service in the 2026-12-24 survey with a separate
// shielded ZEC method (`zecshielded`) for both deposit and delivery.
//
// Quote: POST /api/quotes returns a non-binding quote object (15-minute
// expiry, accepted:false, no deposit address; the docs say "Quotes do not
// move funds"). No order and no deposit address is ever created. The
// settleAmount is net of every fee (docs: "use the returned settleAmount
// and fees; do not subtract fees again").
//
// Address probe: GET /api/addresses/validate, keyless. The transparent
// control goes through the transparent `zec` method; the shielded kinds go
// through `zecshielded`, which is the method a shielded buyer would use.
// No EEA restriction and no anti-bot clause found in its terms (read
// 2026-12-24). Counter-asset: BTC.

const bitcoinvnBase = "https://bitcoinvn.io/api"

type BitcoinVN struct{}

func (*BitcoinVN) Slug() string          { return "bitcoinvn" }
func (*BitcoinVN) Cohort() Cohort        { return CohortNoAccount }
func (*BitcoinVN) Budget() time.Duration { return 2 * time.Second }
func (*BitcoinVN) Cells() []Cell {
	return []Cell{{"XMR", Buy}, {"XMR", Sell}, {"ZEC", Buy}, {"ZEC", Sell}}
}

func bitcoinvnMethod(asset string, d Direction) (string, string) {
	m := "xmr"
	if asset == "ZEC" {
		m = "zecshielded" // the bench's ZEC is shielded both ways
	}
	if d == Buy {
		return "btc", m
	}
	return m, "btc"
}

type bvnQuote struct {
	DepositAmount float64 `json:"depositAmount"`
	SettleAmount  float64 `json:"settleAmount"`
	Message       string  `json:"message"`
	Error         string  `json:"error"`
}

func (b *BitcoinVN) Quote(ctx context.Context, req QuoteRequest) Quote {
	dep, settle := bitcoinvnMethod(req.Asset, req.Direction)
	unit := "BTC"
	if req.Direction == Sell {
		unit = req.Asset
	}
	amt, ok := sizeIn(req, unit)
	if !ok {
		return Quote{Outcome: OutcomeRefStale, Reason: ReasonRefStale}
	}
	r := doJSON(ctx, "POST", bitcoinvnBase+"/quotes",
		map[string]any{"depositMethod": dep, "settleMethod": settle, "depositAmount": round8(amt)}, nil)
	return parseBitcoinVN(r, amt)
}

func parseBitcoinVN(r HTTPResult, amt float64) Quote {
	if r.Outcome != "" {
		return Quote{Outcome: r.Outcome, Reason: r.Reason}
	}
	var q bvnQuote
	if decode(r, &q) != nil {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	if r.Status >= 400 {
		return Quote{Outcome: OutcomeRefused, Reason: instantReason(q.Message + " " + q.Error)}
	}
	if q.SettleAmount <= 0 {
		return Quote{Outcome: OutcomeOutage, Reason: ReasonBadBody}
	}
	return Quote{Outcome: OutcomeOK, Counter: "BTC", InAmount: amt, OutAmount: q.SettleAmount}
}

func (b *BitcoinVN) AcceptsZecAddress(ctx context.Context, address string, _ *RefSnapshot) (bool, Outcome, string) {
	method := "zecshielded"
	if len(address) > 1 && address[0] == 't' {
		method = "zec" // the control: transparent through the transparent method
	}
	r := doJSON(ctx, "GET", bitcoinvnBase+"/addresses/validate?transferMethod="+method+"&address="+url.QueryEscape(address), nil, nil)
	return parseValidate(r, "valid")
}

// parseValidate reads {"<field>": bool} address-validation answers.
func parseValidate(r HTTPResult, field string) (bool, Outcome, string) {
	if r.Outcome != "" {
		return false, r.Outcome, r.Reason
	}
	var body map[string]any
	if decode(r, &body) != nil {
		return false, OutcomeOutage, ReasonBadBody
	}
	v, ok := body[field].(bool)
	if !ok {
		return false, OutcomeOutage, ReasonBadBody
	}
	if !v {
		return false, OutcomeOK, ReasonBadAddress
	}
	return true, OutcomeOK, ""
}

func round8(v float64) float64 {
	return float64(int64(v*1e8+0.5)) / 1e8
}

// SeparateShieldedValidator: the control runs on `zec`, shielded kinds on
// `zecshielded`.
func (*BitcoinVN) SeparateShieldedValidator() bool { return true }

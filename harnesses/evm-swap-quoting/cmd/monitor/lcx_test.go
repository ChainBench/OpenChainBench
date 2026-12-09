package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// lcxSeen is what the canned server recorded about the one request it got.
type lcxSeen struct {
	method string
	auth   string
	ctype  string
	body   map[string]any
}

func lcxAt(t *testing.T, status int, body string, pair TestPair) (Quote, lcxSeen, error) {
	t.Helper()
	// Handed over on a channel: the handler runs on the server's goroutine,
	// and the race detector does not count the socket as synchronisation.
	seenCh := make(chan lcxSeen, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var seen lcxSeen
		seen.method = r.Method
		seen.auth = r.Header.Get("Authorization")
		seen.ctype = r.Header.Get("Content-Type")
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &seen.body)
		seenCh <- seen
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)

	old := lcxBaseURL
	lcxBaseURL = srv.URL
	t.Cleanup(func() { lcxBaseURL = old })

	p := NewLCXProvider("eu-west", "test-key")
	q, err := p.Probe(context.Background(), pair)
	var seen lcxSeen
	select {
	case seen = <-seenCh:
	default:
	}
	return q, seen, err
}

// The first basket pair: 1 ETH to USDT on Ethereum, native on the sell side.
var lcxEthPair = TestPair{
	Chain: "ethereum", ChainId: 1,
	TokenIn: NativeSentinel, TokenOut: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
	TokenInSym: "ETH", TokenOutSym: "USDT",
	AmountWei: "1000000000000000000", TokenInDec: 18, TokenOutDec: 6,
}

// The response printed on dex.lcx.com/docs/quickstart ("Reading the
// response"), verbatim. It is the documented shape, not a live capture: no
// call was made to the LCX API to write this test. The docs example is WETH
// to USDC, not this pair's ETH to USDT; the adapter does not check tokens,
// so only the shape matters here.
const lcxDocBody = `{
  "success": true,
  "data": {
    "quote": {
      "quoteId": "q_1_2_1785331092",
      "chainId": 1,
      "blockNumber": 25638739,
      "expiresAt": 1785331212,
      "input":  { "amount": "1000000000000000000", "token": "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" },
      "output": {
        "amount": "1900850015",
        "minimumAmount": "1891345764",
        "token": "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
      },
      "priceImpactPct": 0.05,
      "usdValueIn": 1901.8,
      "usdValueOut": 1900.85,
      "slippageBps": 50,
      "gasEstimateWei": "51205426350000",
      "gasFeeUSD": 0.0974,
      "venues": ["uniswap-v3"],
      "spender": "0x…",
      "stale": false
    }
  }
}`

func TestLCXReadsTheDocumentedQuote(t *testing.T) {
	q, _, err := lcxAt(t, 200, lcxDocBody, lcxEthPair)
	if err != nil || !q.OK {
		t.Fatalf("the documented response must parse: ok=%v err=%v", q.OK, err)
	}
	if q.OutAmount != "1900850015" {
		t.Errorf("output.amount must survive verbatim, got %q", q.OutAmount)
	}
	if q.OutAlreadyScaled {
		t.Error("LCX returns base units; the amount must not be marked pre-scaled")
	}
	if q.Block != 25638739 {
		t.Errorf("blockNumber must be published, got %d", q.Block)
	}
	// The quickstart example prints no fee block, so nothing is declared.
	// TestLCXReadsTheFeeBlock covers the block itself.
	if q.FeeBps != -1 {
		t.Errorf("an undeclared fee stays -1, got %v", q.FeeBps)
	}
	// gasEstimateWei is a total cost in wei, neither units nor a price.
	if q.GasUnits != 0 || q.GasPriceWei != 0 {
		t.Errorf("gasEstimateWei must not be published as units or price, got %d / %v",
			q.GasUnits, q.GasPriceWei)
	}
}

// The fee block as printed on dex.lcx.com/docs/stablecoin-quote, placed in
// the quote where LCX engineering confirmed it sits (data.quote.fee). The
// other cases are synthetic ("earning" is the status LCX engineering gives
// for a fee that is being paid): they pin down that an unreadable block
// leaves the fee undeclared and never fails the quote.
func TestLCXReadsTheFeeBlock(t *testing.T) {
	body := func(fee string) string {
		return `{"success": true, "data": {"quote": {"blockNumber": 1, ` +
			`"output": {"amount": "1900850015"}` + fee + `}}}`
	}
	cases := []struct {
		name string
		fee  string
		want float64
	}{
		{"documented block, no integrator fee", `, "fee": {"bps": 0, "amount": "0", "integratorSource": "none"}`, 0},
		{"integrator fee of 30 bps", `, "fee": {"bps": 30, "status": "earning"}`, 30},
		{"bps as a string", `, "fee": {"bps": "30"}`, 30},
		{"fractional bps", `, "fee": {"bps": 12.5}`, 12.5},
		{"no block", ``, -1},
		{"null block", `, "fee": null`, -1},
		{"block is not an object", `, "fee": "none"`, -1},
		{"block without bps", `, "fee": {"amount": "0"}`, -1},
		{"null bps", `, "fee": {"bps": null}`, -1},
		{"negative bps", `, "fee": {"bps": -5}`, -1},
		{"bps is not a number", `, "fee": {"bps": "n/a"}`, -1},
		{"bps above 100%", `, "fee": {"bps": 20000}`, -1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			q, _, err := lcxAt(t, 200, body(tc.fee), lcxEthPair)
			if err != nil || !q.OK {
				t.Fatalf("the fee block must never fail the quote: ok=%v err=%v", q.OK, err)
			}
			if q.OutAmount != "1900850015" {
				t.Errorf("output.amount must survive verbatim, got %q", q.OutAmount)
			}
			if q.FeeBps != tc.want {
				t.Errorf("FeeBps: want %v, got %v", tc.want, q.FeeBps)
			}
		})
	}
}

func TestLCXSendsTheDocumentedRequest(t *testing.T) {
	_, seen, _ := lcxAt(t, 200, lcxDocBody, lcxEthPair)
	if seen.method != "POST" {
		t.Errorf("POST /v1/quote, got %s", seen.method)
	}
	if seen.auth != "Bearer test-key" {
		t.Errorf("key goes in a Bearer header, got %q", seen.auth)
	}
	if !strings.HasPrefix(seen.ctype, "application/json") {
		t.Errorf("JSON body, got content-type %q", seen.ctype)
	}
	// encoding/json decodes numbers into float64.
	if seen.body["chainId"] != float64(1) {
		t.Errorf("chainId must be the numeric id, got %v", seen.body["chainId"])
	}
	if seen.body["tokenIn"] != ZeroAddress {
		t.Errorf("native ETH must be sent as the zero address, got %v", seen.body["tokenIn"])
	}
	if seen.body["tokenOut"] != lcxEthPair.TokenOut {
		t.Errorf("an ERC-20 passes through unchanged, got %v", seen.body["tokenOut"])
	}
	if seen.body["amountIn"] != "1000000000000000000" {
		t.Errorf("amountIn is the base-unit string, got %v", seen.body["amountIn"])
	}
	if _, human := seen.body["amount"]; human {
		t.Error("amount and amountIn must never both be sent")
	}
}

// Native on the BUY side (the Arbitrum pair, 100 USDC to ETH).
func TestLCXMapsNativeOnTheBuySide(t *testing.T) {
	arb := TestPair{
		Chain: "arbitrum", ChainId: 42161,
		TokenIn: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", TokenOut: NativeSentinel,
		TokenInSym: "USDC", TokenOutSym: "ETH",
		AmountWei: "100000000", TokenInDec: 6, TokenOutDec: 18,
	}
	_, seen, _ := lcxAt(t, 200, lcxDocBody, arb)
	if seen.body["tokenOut"] != ZeroAddress {
		t.Errorf("native ETH out must be the zero address, got %v", seen.body["tokenOut"])
	}
}

// The envelope on /docs/errors. The first seven cases pair each code with
// the status the docs give it; the messages are placeholders. The rest are
// synthetic on purpose: a gateway page, a code on a 200 (pricing_unreliable
// is documented as 409), an empty or zero amount, and a body that is not
// JSON.
func TestLCXRefusalsAreNotQuotes(t *testing.T) {
	cases := []struct {
		name   string
		status int
		body   string
	}{
		{"no_route", 400, `{"success": false, "code": "no_route", "message": "No route found for this pair at this size."}`},
		{"insufficient_liquidity", 422, `{"success": false, "code": "insufficient_liquidity", "message": "thin", "maxAmountIn": null}`},
		{"invalid key", 401, `{"success": false, "code": "INVALID_API_KEY", "message": "Unknown key."}`},
		{"ip pinned", 403, `{"success": false, "code": "IP_NOT_ALLOWED", "message": "Not on the list."}`},
		{"rate limited", 429, `{"success": false, "code": "RATE_LIMITED", "message": "Slow down."}`},
		{"quota spent", 429, `{"success": false, "code": "QUOTA_EXCEEDED", "message": "Month spent."}`},
		{"engine timeout", 503, `{"success": false, "code": "quote_unavailable", "message": "Retry shortly."}`},
		{"gateway page", 502, `<html>bad gateway</html>`},
		{"success false on 200", 200, `{"success": false, "code": "pricing_unreliable", "message": "No."}`},
		{"empty output", 200, `{"success": true, "data": {"quote": {"output": {"amount": ""}}}}`},
		{"zero output", 200, `{"success": true, "data": {"quote": {"output": {"amount": "0"}}}}`},
		{"not json", 200, `ok`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			q, _, err := lcxAt(t, tc.status, tc.body, lcxEthPair)
			if err == nil || q.OK {
				t.Errorf("must not produce a quote: ok=%v err=%v", q.OK, err)
			}
			if q.OutAmount != "" {
				t.Errorf("a failed probe carries no amount, got %q", q.OutAmount)
			}
		})
	}
}

func TestLCXErrorTypeLabelIsBounded(t *testing.T) {
	if got := lcxErrorType(503, "quote_unavailable"); got != "api_quote_unavailable" {
		t.Errorf("a documented code names the label, got %q", got)
	}
	if got := lcxErrorType(500, "something the docs never listed"); got != "http_500" {
		t.Errorf("an undocumented code falls back to the status, got %q", got)
	}
}

func TestLCXCoversTheBasketChains(t *testing.T) {
	p := NewLCXProvider("eu-west", "k")
	// Every chain in today's basket is in LCX's documented coverage table.
	for _, pair := range Basket {
		if !p.Supports(pair.ChainId) {
			t.Errorf("basket chain %d (%s) is in the LCX coverage table", pair.ChainId, pair.Chain)
		}
	}
	// Fantom is not in the table; claiming it would inflate the failure count.
	if p.Supports(250) {
		t.Error("chain 250 is not in the documented coverage")
	}
}

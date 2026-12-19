package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// LCXProvider hits swap-api.lcx.com/v1/quote, the quote endpoint of LCX
// Liberty DEX. One endpoint for every chain, chainId in the JSON body.
//
// What the public docs (dex.lcx.com/docs, read 2026-12-01, re-checked
// 2026-12-02) say, and which
// decides how this file reads the response:
//
//   - Auth is `Authorization: Bearer <key>` and every call needs it; a
//     request without one is answered 401 API_KEY_REQUIRED. So the key is
//     the gate here, as it is for Trnch, Route and 0x: unset LCX_API_KEY
//     and the provider is never built.
//   - Amounts are base units in and out, as integer strings. `amountIn` is
//     sent from pair.AmountWei and `data.quote.output.amount` comes back in
//     the destination token's smallest unit, so OutAlreadyScaled stays false.
//   - Every response has the same outer shape: `success`, with `code` and
//     `message` on a failure and `data` on a success. The docs say to branch
//     on `success` and `code` rather than on the status alone. no_route is
//     a 400 and insufficient_liquidity a 422, so a non-200 is not
//     automatically an "other" error here.
//   - The quote carries `blockNumber`, so Block is published.
//   - LCX states it takes no cut of the swap. The only fee that can appear
//     in a quote is an integrator's own, "stated in the quote's fee block,
//     which is zero for everyone else". LCX engineering confirmed on
//     2026-12-02 that the block is on every quote and that its rate is
//     data.quote.fee.bps, so FeeBps is read from there, per quote. A key on
//     an account with no integrator fee reads 0.
//
// Free plan, per the rate-limits page: 150,000 calls a month at 5 requests a
// second. This harness makes at most one call per tick per region, about
// 130,000 a month across three regions, so a Free key fits, narrowly, if it
// is used for nothing else: the quota belongs to the organisation, not the
// key. Failed requests are not counted.
type LCXProvider struct {
	region string
	apiKey string
	client *http.Client
}

// Base URL as a variable so the test can serve canned bodies against it.
// "https://swap-api.lcx.com" plus "/v1" is the base given in the API overview
// page; the quickstart curl calls exactly this URL.
var lcxBaseURL = "https://swap-api.lcx.com/v1/quote"

func NewLCXProvider(region, apiKey string) *LCXProvider {
	return &LCXProvider{region: region, apiKey: apiKey, client: newWarmHTTPClient()}
}

func (p *LCXProvider) Slug() string { return "lcx" }

// The 22 chain IDs in the Coverage table of dex.lcx.com/docs/introduction.
// Only five of them (1, 56, 8453, 42161, 4663) are in today's basket; the
// rest cost nothing because the scheduler only asks about basket chains.
//
// Note: the docs say to read the live list from GET /v1/chains rather
// than keep one. This adapter does not call /v1/chains at boot because no
// other adapter makes a startup call and a failed boot fetch would silently
// drop the provider. A chain LCX removes would show up as failures on the
// error counters, not as a crash.
//
// Robinhood Chain (4663): LCX engineering confirmed on 2026-12-02 that ETH
// to USDG is LCX's default pair on that chain.
//
// The basket's USDG (0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168) is the
// token LCX Liberty DEX routes to on Robinhood Chain.
func (p *LCXProvider) Supports(chainId int) bool {
	switch chainId {
	case 1, 8453, 42161, 10, 4663, 56, 137, 43114, 130, 143, 999,
		5042, 9745, 57073, 480, 4326, 59144, 1868, 100, 25, 146, 324:
		return true
	}
	return false
}

// lcxNative is how a chain's gas coin is named in a request.
//
// The zero address: LCX engineering confirmed on 2026-12-02 that it is the
// right way to name the native coin in a request. The docs show it in the
// cross-chain example on /docs/quotes-and-execution (tokenOut
// "0x0000000000000000000000000000000000000000" for ETH on Arbitrum).
// The API accepts the 0xEeee... sentinel too; the zero address is sent so
// the request matches the documented example.
const lcxNative = ZeroAddress

// lcxKnownCodes is a subset of the error codes listed on
// dex.lcx.com/docs/errors and /docs/authentication: the ones a same-chain
// quote plausibly returns. Codes for build, cross-chain and permit calls are
// left out. Only these become an error_type label; anything else, documented
// or not, falls back to http_<status>, so an unexpected server string cannot
// grow the label set without bound.
var lcxKnownCodes = map[string]bool{
	"API_KEY_REQUIRED": true, "INVALID_API_KEY": true, "ORIGIN_NOT_ALLOWED": true,
	"IP_NOT_ALLOWED": true, "AUTH_UNAVAILABLE": true, "RATE_LIMITED": true,
	"QUOTA_EXCEEDED": true, "TEMPORARILY_BLOCKED": true, "no_route": true,
	"insufficient_liquidity": true, "pricing_unreliable": true,
	"decimals_mismatch": true, "decimals_required": true,
	"store_unavailable": true, "router_not_deployed": true,
	"native_is_a_token": true, "impact_too_high": true, "transfer_tax": true,
	"transfer_blocked": true, "quote_unavailable": true,
}

func (p *LCXProvider) Probe(ctx context.Context, pair TestPair) (Quote, error) {
	// slippageBps 50 is the documented default, sent explicitly so the
	// request does not change meaning if the default ever does. It sets
	// minimumAmount only; output.amount, which is what is published, does
	// not depend on it.
	body, _ := json.Marshal(map[string]any{
		"chainId":     pair.ChainId,
		"tokenIn":     mapNative(pair.TokenIn, lcxNative),
		"tokenOut":    mapNative(pair.TokenOut, lcxNative),
		"amountIn":    pair.AmountWei,
		"slippageBps": 50,
	})

	req, _ := http.NewRequestWithContext(ctx, "POST", lcxBaseURL, bytes.NewBuffer(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Authorization", "Bearer "+p.apiKey)

	t0 := time.Now()
	resp, err := p.client.Do(req)
	if err != nil {
		RecordOtherError(p.Slug(), pair.Chain, p.region, classifyNetErr(err))
		return failed(), err
	}
	defer resp.Body.Close()
	ms := time.Since(t0).Milliseconds()

	raw, _ := io.ReadAll(resp.Body)

	// Every response, success or failure, is the same envelope. Only the
	// fields below are read. gasEstimateWei is deliberately absent: the
	// quickstart example gives "51205426350000" next to gasFeeUSD 0.0974,
	// which makes it a total gas cost in wei (units times price), not gas
	// units and not a gas price, so it fits neither GasUnits nor GasPriceWei
	// and filling either would publish a wrong number.
	// `message` and `stale` are documented but nothing here acts on them, so
	// they are not decoded: a field that is read for nothing can still fail
	// the unmarshal if its type ever changes.
	var r struct {
		Success bool   `json:"success"`
		Code    string `json:"code"`
		Data    struct {
			Quote struct {
				Output struct {
					Amount string `json:"amount"`
				} `json:"output"`
				// A number in the docs. Decoded as `any` so a type flip to
				// a string cannot fail the whole unmarshal (see numAny).
				BlockNumber any `json:"blockNumber"`
				// On every quote, per LCX engineering (2026-12-02). Decoded
				// as `any` so that a block of an unexpected type cannot
				// fail the whole unmarshal (see lcxFeeBps).
				Fee any `json:"fee"`
			} `json:"quote"`
		} `json:"data"`
	}
	parseErr := json.Unmarshal(raw, &r)

	// 429 covers RATE_LIMITED, QUOTA_EXCEEDED and TEMPORARILY_BLOCKED. All
	// three land on the throttle counter like every other adapter's 429; the
	// code goes into the error so /logs shows which one it was, because
	// QUOTA_EXCEEDED means the month is spent and retrying will not help.
	if resp.StatusCode == 429 {
		RecordThrottled(p.Slug(), pair.Chain, p.region)
		return failed(), fmt.Errorf("429 code=%s", r.Code)
	}
	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		RecordAuthError(p.Slug(), pair.Chain, p.region)
		return failed(), fmt.Errorf("auth status=%d code=%s", resp.StatusCode, r.Code)
	}
	// A structural "cannot route this at this size" is a no-route, not an
	// error: no_route (400) and insufficient_liquidity (422).
	if r.Code == "no_route" || r.Code == "insufficient_liquidity" {
		RecordNoRoute(p.Slug(), pair.Chain, p.region)
		return failed(), fmt.Errorf("no_route code=%s", r.Code)
	}
	if resp.StatusCode != 200 {
		RecordOtherError(p.Slug(), pair.Chain, p.region, lcxErrorType(resp.StatusCode, r.Code))
		return failed(), fmt.Errorf("status=%d code=%s body=%s", resp.StatusCode, r.Code, snippet(raw))
	}
	if parseErr != nil {
		RecordOtherError(p.Slug(), pair.Chain, p.region, "parse")
		return failed(), parseErr
	}
	if !r.Success {
		RecordOtherError(p.Slug(), pair.Chain, p.region, lcxErrorType(resp.StatusCode, r.Code))
		return failed(), fmt.Errorf("success=false code=%s", r.Code)
	}

	out := r.Data.Quote.Output.Amount
	if out == "" || out == "0" {
		RecordNoRoute(p.Slug(), pair.Chain, p.region)
		return failed(), fmt.Errorf("no_route")
	}

	// Note: `stale: true` means the index was behind the head, and the
	// docs say a stale quote will not build. It is not decoded and the
	// quote is still published here, because the board measures what the
	// quote API answers and every other adapter does the same with whatever
	// its API returns. The
	// alternative, counting it as a failure, would need a maintainer's view.
	quote := okQuote(ms, out)
	quote.Block = uintAny(r.Data.Quote.BlockNumber)
	// The fee is read per quote from data.quote.fee.bps. When the block is
	// missing or unreadable FeeBps stays -1 (declared nothing): publishing 0
	// without reading it would be a declaration the response did not make.
	if bps, ok := lcxFeeBps(r.Data.Quote.Fee); ok {
		quote.FeeBps = bps
	}
	return quote, nil
}

// lcxFeeBps reads the rate from a quote's fee block, in basis points.
// The block's fields, per LCX engineering (2026-12-02): bps, amount,
// grossAmount, token, usd, integrator, integratorSource and status. Only
// bps is read. The example on dex.lcx.com/docs/stablecoin-quote shows the
// block for an account with no fee:
//
//	"fee": { "bps": 0, "amount": "0", "integratorSource": "none" }
//
// bps is accepted as a JSON number or a numeric string. Anything else, and
// any value outside 0 to 10000, is reported as not read.
func lcxFeeBps(fee any) (float64, bool) {
	block, ok := fee.(map[string]any)
	if !ok {
		return 0, false
	}
	var bps float64
	switch x := block["bps"].(type) {
	case float64:
		bps = x
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(x), 64)
		if err != nil {
			return 0, false
		}
		bps = f
	default:
		return 0, false
	}
	if math.IsNaN(bps) || bps < 0 || bps > 10000 {
		return 0, false
	}
	return bps, true
}

// lcxErrorType names the error_type label for a failed probe: the
// documented code when there is one, the HTTP status otherwise.
func lcxErrorType(status int, code string) string {
	if lcxKnownCodes[code] {
		return "api_" + strings.ToLower(code)
	}
	return fmt.Sprintf("http_%d", status)
}

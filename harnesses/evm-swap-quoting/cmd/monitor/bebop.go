package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// BebopProvider hits api.bebop.xyz/pmm/<slug>/v3/quote. The router
// /v1/quote endpoint was retired (HTTP 410 "call /pmm/<chain>/v3/quote
// instead", seen 2026-12-30). No-key but requires `source: openchainbench`.
// v3 returns the quote at the top level (buyTokens, tx) or an `error`
// object; errorCode 102 is "insufficient liquidity", a real no-route.
// RFQ: output is net-of-fees, gasless settlement for the taker.
// IMPORTANT: Bebop requires EIP-55 checksum on token addresses (lowercase USDT
// returns errorCode 101). Bebop also rejects native ETH on JAM/PMM executors,
// so we substitute the wrapped-native equivalent on the sell side.
type BebopProvider struct {
	region string
	client *http.Client
}

func NewBebopProvider(region string) *BebopProvider {
	return &BebopProvider{region: region, client: newWarmHTTPClient()}
}

func (p *BebopProvider) Slug() string { return "bebop" }

func (p *BebopProvider) Supports(chainId int) bool {
	// Per bebop docs: ethereum, base, arbitrum, bsc, polygon, optimism, taiko.
	switch chainId {
	case 1, 10, 56, 137, 8453, 42161:
		return true
	}
	return false
}

// wrappedNative maps a chainId to its wrapped-native ERC20 (WETH, WBNB, etc.).
// Bebop's PMM executors don't accept native-ETH as a sell-token, so we wrap.
var wrappedNative = map[int]string{
	1:     "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
	10:    "0x4200000000000000000000000000000000000006", // WETH on Optimism
	56:    "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", // WBNB
	137:   "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", // WMATIC
	8453:  "0x4200000000000000000000000000000000000006", // WETH on Base
	42161: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", // WETH on Arbitrum
}

func (p *BebopProvider) Probe(ctx context.Context, pair TestPair) (Quote, error) {
	slug := ChainSlugFor(pair.ChainId)
	if slug == "" {
		return failed(), fmt.Errorf("unsupported chain")
	}
	// Substitute native sentinel with the wrapped equivalent on sell side.
	tokenIn := pair.TokenIn
	if strings.EqualFold(tokenIn, NativeSentinel) {
		wrapped, ok := wrappedNative[pair.ChainId]
		if !ok {
			return failed(), fmt.Errorf("no wrapped-native for chain %d", pair.ChainId)
		}
		tokenIn = wrapped
	}
	tokenOut := pair.TokenOut
	if strings.EqualFold(tokenOut, NativeSentinel) {
		wrapped, ok := wrappedNative[pair.ChainId]
		if !ok {
			return failed(), fmt.Errorf("no wrapped-native for chain %d", pair.ChainId)
		}
		tokenOut = wrapped
	}

	q := url.Values{}
	q.Set("sell_tokens", tokenIn)
	q.Set("buy_tokens", tokenOut)
	q.Set("sell_amounts", pair.AmountWei)
	q.Set("taker_address", "0xbb663a119193cA68512c351b0fdfDEB9c22Dc416")
	q.Set("gasless", "false")
	q.Set("approval_type", "Standard")
	endpoint := fmt.Sprintf("https://api.bebop.xyz/pmm/%s/v3/quote?%s", slug, q.Encode())

	req, _ := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	req.Header.Set("source", "openchainbench")

	t0 := time.Now()
	resp, err := p.client.Do(req)
	if err != nil {
		RecordOtherError(p.Slug(), pair.Chain, p.region, classifyNetErr(err))
		return failed(), err
	}
	defer resp.Body.Close()
	ms := time.Since(t0).Milliseconds()

	if resp.StatusCode == 429 {
		RecordThrottled(p.Slug(), pair.Chain, p.region)
		return failed(), fmt.Errorf("429")
	}
	body, _ := io.ReadAll(resp.Body)
	res := parseBebopV3(body)
	switch res.kind {
	case bebopParseError:
		RecordOtherError(p.Slug(), pair.Chain, p.region, "parse")
		return failed(), fmt.Errorf("parse")
	case bebopNoRoute:
		RecordNoRoute(p.Slug(), pair.Chain, p.region)
		return failed(), fmt.Errorf("no_route: %s", res.msg)
	case bebopAPIError:
		RecordOtherError(p.Slug(), pair.Chain, p.region, "api_error")
		return failed(), fmt.Errorf("api_error: %s", res.msg)
	}
	quote := okQuote(ms, res.amount)
	// RFQ settlement, so this is the taker's cost to accept the maker's
	// signed quote rather than the cost of a route search.
	quote.GasUnits = uintAny(res.gas)
	quote.GasPriceWei = numAny(res.gasPrice)
	return quote, nil
}

type bebopKind int

const (
	bebopOK bebopKind = iota
	bebopNoRoute
	bebopAPIError
	bebopParseError
)

type bebopResult struct {
	kind          bebopKind
	amount, msg   string
	gas, gasPrice any
}

// parseBebopV3 reads a /pmm/<chain>/v3/quote body. Bebop answers 200 for
// errors too, so the body decides: an `error` object (102 = insufficient
// liquidity, a no-route; anything else an API error), or the quote with
// buyTokens at the top level, keyed by the checksummed address.
func parseBebopV3(body []byte) bebopResult {
	var r struct {
		BuyTokens map[string]struct {
			Amount string `json:"amount"`
		} `json:"buyTokens"`
		Tx struct {
			Gas      any `json:"gas"`
			GasPrice any `json:"gasPrice"`
		} `json:"tx"`
		Error *struct {
			ErrorCode int    `json:"errorCode"`
			Message   string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &r); err != nil {
		return bebopResult{kind: bebopParseError}
	}
	if r.Error != nil {
		msg := fmt.Sprintf("%d %s", r.Error.ErrorCode, r.Error.Message)
		if r.Error.ErrorCode == 102 {
			return bebopResult{kind: bebopNoRoute, msg: msg}
		}
		return bebopResult{kind: bebopAPIError, msg: msg}
	}
	var amount string
	for _, v := range r.BuyTokens {
		amount = v.Amount
		break
	}
	if amount == "" || amount == "0" {
		return bebopResult{kind: bebopNoRoute, msg: "zero_out"}
	}
	return bebopResult{kind: bebopOK, amount: amount, gas: r.Tx.Gas, gasPrice: r.Tx.GasPrice}
}

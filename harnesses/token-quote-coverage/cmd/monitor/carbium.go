package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net/http"
)

// CarbiumProvider posts a JSON-RPC `quote` to services.carbium.sh for Solana tokens.
// It needs an API key: with no key the endpoint takes 30 calls a minute per IP, and
// a tick fires every token at once.
type CarbiumProvider struct {
	client *http.Client
	apiKey string
}

func NewCarbiumProvider(apiKey string) *CarbiumProvider {
	return &CarbiumProvider{client: newWarmHTTPClient(), apiKey: apiKey}
}

func (p *CarbiumProvider) Slug() string { return "carbium" }

func (p *CarbiumProvider) SupportsChain(chain string) bool {
	return chain == "solana"
}

func (p *CarbiumProvider) Quote(ctx context.Context, token Token) (ok bool) {
	// The same probe Jupiter gets: 1 USDC in, 5000 bps slippage.
	payload := fmt.Sprintf(
		`{"jsonrpc":"2.0","id":1,"method":"quote","params":{"src_mint":%q,"dst_mint":%q,"amount_in":"1000000","slippage_bps":5000}}`,
		jupiterUSDCMint, token.Address,
	)

	req, err := http.NewRequestWithContext(ctx, "POST", "https://services.carbium.sh", bytes.NewReader([]byte(payload)))
	if err != nil {
		RecordProbeDetailed(p.Slug(), token.Venue, token.Chain, false, false)
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-key", p.apiKey)

	resp, err := p.client.Do(req)
	if err != nil {
		fmt.Printf("[carbium] %s/%s net error: %s\n", token.Chain, token.Address, classifyNetErr(err))
		RecordProbeDetailed(p.Slug(), token.Venue, token.Chain, false, false)
		return false
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)

	if resp.StatusCode != 200 {
		fmt.Printf("[carbium] %s/%s status=%d body=%s\n", token.Chain, token.Address, resp.StatusCode, snippet(body))
		RecordProbeDetailed(p.Slug(), token.Venue, token.Chain, false, false)
		return false
	}

	// A token the router has no route for answers HTTP 200 with a JSON-RPC error:
	// the API answered, the token is a miss.
	var r struct {
		Result struct {
			DestAmountOut string `json:"destAmountOut"`
		} `json:"result"`
		Error *struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(body, &r); err != nil {
		fmt.Printf("[carbium] %s/%s parse error: %v\n", token.Chain, token.Address, err)
		RecordProbeDetailed(p.Slug(), token.Venue, token.Chain, true, false)
		return false
	}
	if r.Error != nil {
		fmt.Printf("[carbium] %s/%s: %d %s\n", token.Chain, token.Address, r.Error.Code, r.Error.Message)
		RecordProbeDetailed(p.Slug(), token.Venue, token.Chain, true, false)
		return false
	}

	// destAmountOut is a decimal string in base units and can pass 2^63.
	n, parsed := new(big.Int).SetString(r.Result.DestAmountOut, 10)
	ok = parsed && n.Sign() > 0
	RecordProbeDetailed(p.Slug(), token.Venue, token.Chain, true, ok)
	return ok
}

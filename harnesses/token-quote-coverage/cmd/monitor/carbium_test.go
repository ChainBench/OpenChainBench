package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

// cannedTransport answers every request with one status and body and keeps
// what the adapter sent.
type cannedTransport struct {
	status int
	answer string
	method string
	key    string
	body   []byte
}

func (ct *cannedTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	ct.method = r.Method
	ct.key = r.Header.Get("x-api-key")
	ct.body, _ = io.ReadAll(r.Body)
	return &http.Response{
		StatusCode: ct.status,
		Body:       io.NopCloser(strings.NewReader(ct.answer)),
		Header:     http.Header{},
		Request:    r,
	}, nil
}

// Carbium answers a token it cannot route with HTTP 200 and a JSON-RPC error,
// so a hit is an output amount above zero, never the status alone.
func TestCarbiumCountsAHitOnlyOnAnOutputAmount(t *testing.T) {
	token := Token{Address: "So11111111111111111111111111111111111111112", Chain: "solana", Venue: "all"}
	cases := []struct {
		name   string
		status int
		answer string
		want   bool
	}{
		{"an amount", 200, `{"jsonrpc":"2.0","id":1,"result":{"destAmountOut":"4821"}}`, true},
		{"an amount past 2^63", 200, `{"jsonrpc":"2.0","id":1,"result":{"destAmountOut":"92233720368547758070"}}`, true},
		{"a zero amount", 200, `{"jsonrpc":"2.0","id":1,"result":{"destAmountOut":"0"}}`, false},
		{"no route, at HTTP 200", 200, `{"jsonrpc":"2.0","id":1,"error":{"code":-32051,"message":"no route"}}`, false},
		{"rate limited", 429, `{"jsonrpc":"2.0","id":1,"error":{"code":-32005,"message":"rate limit exceeded"}}`, false},
	}
	for _, c := range cases {
		ct := &cannedTransport{status: c.status, answer: c.answer}
		p := &CarbiumProvider{client: &http.Client{Transport: ct}, apiKey: "test-key"}
		if got := p.Quote(context.Background(), token); got != c.want {
			t.Errorf("%s: hit = %v, want %v", c.name, got, c.want)
		}
		if ct.method != "POST" || ct.key != "test-key" {
			t.Errorf("%s: sent %s with key %q, want POST with the key in x-api-key", c.name, ct.method, ct.key)
		}
		var sent struct {
			Method string `json:"method"`
			Params struct {
				Src      string `json:"src_mint"`
				Dst      string `json:"dst_mint"`
				AmountIn string `json:"amount_in"`
				Slippage int    `json:"slippage_bps"`
			} `json:"params"`
		}
		if err := json.Unmarshal(ct.body, &sent); err != nil {
			t.Fatalf("%s: the request body is not JSON: %v", c.name, err)
		}
		if sent.Method != "quote" || sent.Params.Src != jupiterUSDCMint || sent.Params.Dst != token.Address ||
			sent.Params.AmountIn != "1000000" || sent.Params.Slippage != 5000 {
			t.Errorf("%s: sent %+v, want quote of 1 USDC into the token at 5000 bps", c.name, sent)
		}
	}
}

package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

type metastreamsCall struct {
	path  string
	query url.Values
	auth  string
}

func metastreamsServer(
	t *testing.T, status int, body string,
) (*MetastreamsProvider, *metastreamsCall) {
	t.Helper()
	got := &metastreamsCall{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.path = r.URL.Path
		got.query = r.URL.Query()
		got.auth = r.Header.Get("Authorization")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return &MetastreamsProvider{apiKey: "k", baseURL: srv.URL}, got
}

const (
	binanceHotWallet = "0x8894e0a0c962cb723c1976a4421c95949be2d4e3"
	solanaAnchor     = "DSoamqV65mzouroy6nc6kKrwPbZ9nBgcTyYisEmyoDuc"
)

const metastreamsBinanceHotWallet = `{
  "asOf": 1789632015120,
  "totalValueUsd": "0",
  "spot": {"valueUsd": "0", "chains": []},
  "wallets": [{
    "addresses": {"evm": "0x8894e0a0c962cb723c1976a4421c95949be2d4e3", "solana": null},
    "spot": {"valueUsd": "0", "chains": []},
    "identities": [
      {"chain": "base", "identities": [{"source": "registry", "displayName": "Base Name"}]},
      {"chain": "bsc", "identities": [
        {"source": "codex", "displayName": "Wallet", "handle": null},
        {"source": "arkham", "displayName": null, "handle": "Binance: Hot Wallet"}
      ]}
    ]
  }]
}`

func TestMetastreamsNamesTheWalletOnTheAnchorsChain(t *testing.T) {
	p, got := metastreamsServer(t, 200, metastreamsBinanceHotWallet)

	res := p.Lookup(context.Background(), "bnb", binanceHotWallet)

	if !res.HasLabel || res.Label != "Binance: Hot Wallet" || res.Err != nil {
		t.Fatalf("got %+v", res)
	}
	if got.path != "/v1/portfolio" || got.auth != "Bearer k" {
		t.Fatalf("path %q, authorization %q", got.path, got.auth)
	}
	if got.query.Get("chains") != "bsc" || got.query.Get("wallets") != binanceHotWallet {
		t.Fatalf("query %v", got.query)
	}
}

func TestMetastreamsMisses(t *testing.T) {
	cases := []struct {
		name    string
		status  int
		body    string
		wantErr bool
	}{
		{"no identities", 200, `{"wallets":[{"addresses":{"evm":null,"solana":"x"}}]}`, false},
		{"other chain only", 200, metastreamsBinanceHotWallet, false},
		{"rate limited", 429, `{}`, true},
		{"malformed", 200, `{"wallets":`, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p, _ := metastreamsServer(t, tc.status, tc.body)

			res := p.Lookup(context.Background(), "solana", solanaAnchor)

			if res.HasLabel || (res.Err != nil) != tc.wantErr {
				t.Fatalf("got %+v", res)
			}
		})
	}
}

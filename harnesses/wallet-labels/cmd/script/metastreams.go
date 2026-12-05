package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"time"
)

// Metastreams names wallets on GET /v1/portfolio: each wallet carries its
// `identities` per chain, one entry per source (registry, codex, axiom, pump,
// arkham...), whether or not the wallet holds anything. The read is scoped to
// the anchor's chain, and the first non-generic name on that chain is the label.
//
// One credit per wallet per call, so an anchor costs one credit per 30-minute
// pass (34 Solana and BNB anchors: about 1,600 a day).
type MetastreamsProvider struct {
	apiKey  string
	baseURL string
}

func NewMetastreamsProvider(key string) *MetastreamsProvider {
	return &MetastreamsProvider{apiKey: key, baseURL: "https://api.metastreams.io"}
}

func (p *MetastreamsProvider) Name() string { return "metastreams" }

// Metastreams' spot chains that are on the anchor list, keyed by the harness
// chain id, with the Metastreams chain slug. Robinhood Chain and Elysium are
// covered by Metastreams but have no anchors.
var metastreamsChains = map[string]string{
	"solana": "solana",
	"bnb":    "bsc",
}

func (p *MetastreamsProvider) Supports(chain string) bool {
	_, ok := metastreamsChains[chain]
	return ok
}

func (p *MetastreamsProvider) Lookup(ctx context.Context, chain, address string) LabelResult {
	res := LabelResult{Provider: p.Name(), Chain: chain, Address: address}
	slug, ok := metastreamsChains[chain]
	if !ok || p.apiKey == "" {
		return res
	}
	start := time.Now()
	label, err := p.identity(ctx, slug, address)
	res.LatencyMs = time.Since(start).Milliseconds()
	if err != nil {
		res.Err = err
		return res
	}
	res.HasLabel = label != ""
	res.Label = label
	return res
}

func (p *MetastreamsProvider) identity(ctx context.Context, slug, address string) (string, error) {
	u := p.baseURL + "/v1/portfolio?chains=" + slug + "&wallets=" + url.QueryEscape(address)
	req, _ := http.NewRequestWithContext(ctx, "GET", u, nil)
	req.Header.Set("Authorization", "Bearer "+p.apiKey)
	req.Header.Set("Accept", "application/json")
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("status_%d", resp.StatusCode)
	}
	var body metastreamsPortfolio
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return "", fmt.Errorf("parse: %w", err)
	}
	return body.firstIdentity(slug), nil
}

type metastreamsPortfolio struct {
	Wallets []struct {
		Identities []struct {
			Chain      string `json:"chain"`
			Identities []struct {
				DisplayName *string `json:"displayName"`
				Handle      *string `json:"handle"`
			} `json:"identities"`
		} `json:"identities"`
	} `json:"wallets"`
}

// firstIdentity returns the first non-generic name the sources give on slug.
func (b metastreamsPortfolio) firstIdentity(slug string) string {
	for _, w := range b.Wallets {
		for _, c := range w.Identities {
			if c.Chain != slug {
				continue
			}
			for _, id := range c.Identities {
				for _, s := range []*string{id.DisplayName, id.Handle} {
					if s != nil && !genericLabel(*s) {
						return *s
					}
				}
			}
		}
	}
	return ""
}

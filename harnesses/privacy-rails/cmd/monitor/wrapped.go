package main

import (
	"context"
	"encoding/json"
	"strconv"
)

// Wrapped tokens: the gap between a wrapped token's mid and the native
// asset's reference mid. Published on its own "bridge" line and never
// ranked as a route: holding a wrapped token is a claim on an issuer, not
// the privacy asset.
//
// Hyperliquid spot pairs are found by token name each cycle rather than by
// a pinned pair id, and priced from the l2Book's best bid and ask: the
// midPx field of spotMetaAndAssetCtxs did not line up with the pair on
// 2026-12-24 (HXMR read 0.5 USDC against a 386.5 / 388.7 book).

const hlInfo = "https://api.hyperliquid.xyz/info"

var hlWrapped = []struct{ token, asset string }{
	{"HXMR", "XMR"}, // Wagyu bridge token, 2-of-3 multisig custody
	{"XMR2", "XMR"}, // Beluga
	{"XMRN", "XMR"}, // noiho.xyz
	{"UZEC", "ZEC"}, // Unit (Hyperunit), transparent ZEC only
}

func wrappedGaps(ctx context.Context, ref *RefSnapshot) {
	r := doJSON(ctx, "POST", hlInfo, map[string]string{"type": "spotMeta"}, nil)
	if r.Outcome != "" {
		return
	}
	pairs, err := parseHLSpotMeta(r.Body)
	if err != nil {
		logf("hyperliquid spotMeta: %v", err)
		return
	}
	for _, w := range hlWrapped {
		coin, ok := pairs[w.token]
		if !ok {
			wrappedGapBps.DeleteLabelValues(w.token, "hyperliquid", w.asset)
			continue
		}
		native, okN := ref.Price(w.asset)
		usdc, okU := ref.Price("USDC")
		b := doJSON(ctx, "POST", hlInfo, map[string]string{"type": "l2Book", "coin": coin}, nil)
		mid, okB := hlMid(b)
		if !okN || !okU || !okB {
			wrappedGapBps.DeleteLabelValues(w.token, "hyperliquid", w.asset)
			continue
		}
		wrappedGapBps.WithLabelValues(w.token, "hyperliquid", w.asset).Set((mid*usdc/native - 1) * 1e4)
	}
}

// parseHLSpotMeta maps a base token name to its USDC pair's coin id ("@N").
func parseHLSpotMeta(body []byte) (map[string]string, error) {
	var meta struct {
		Tokens []struct {
			Name  string `json:"name"`
			Index int    `json:"index"`
		} `json:"tokens"`
		Universe []struct {
			Name   string `json:"name"`
			Tokens []int  `json:"tokens"`
		} `json:"universe"`
	}
	if err := json.Unmarshal(body, &meta); err != nil {
		return nil, err
	}
	names := map[int]string{}
	for _, t := range meta.Tokens {
		names[t.Index] = t.Name
	}
	out := map[string]string{}
	for _, u := range meta.Universe {
		if len(u.Tokens) == 2 && names[u.Tokens[1]] == "USDC" {
			out[names[u.Tokens[0]]] = u.Name
		}
	}
	return out, nil
}

func hlMid(r HTTPResult) (float64, bool) {
	if r.Outcome != "" {
		return 0, false
	}
	var book struct {
		Levels [][]struct {
			Px string `json:"px"`
		} `json:"levels"`
	}
	if json.Unmarshal(r.Body, &book) != nil || len(book.Levels) != 2 ||
		len(book.Levels[0]) == 0 || len(book.Levels[1]) == 0 {
		return 0, false
	}
	bid, e1 := strconv.ParseFloat(book.Levels[0][0].Px, 64)
	ask, e2 := strconv.ParseFloat(book.Levels[1][0].Px, 64)
	if e1 != nil || e2 != nil || bid <= 0 || ask <= 0 || bid >= ask {
		return 0, false
	}
	return (bid + ask) / 2, true
}

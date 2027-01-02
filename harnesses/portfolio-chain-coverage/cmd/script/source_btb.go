package main

import (
	"encoding/json"
	"fmt"
	"time"
)

// BTB Finance. No key: the public tier allows 20 calls a minute per IP,
// so the sweep is spaced wider than the shared sweepSpacing.
//
// verified: GET /api/v1/wallets/<addr>/tokens per wallet: the shared
//
//	EVM address, every funded 20-byte 0x probe wallet, and the
//	shared Solana and Sui addresses (the only non-EVM address
//	types the endpoint takes). Each call sums tokens[].usd per
//	chain and contributes the chains above $1.
//
// listed:   the API has no catalog endpoint for wallet chains. Every
//
//	EVM answer names the chains it read (chainsRead), so listed
//	is the union of those plus Solana and Sui, exported with
//	listed_source="probe" like Moralis.
const btbBaseDefault = "https://btb.finance"

// btbSweepSpacing keeps the sweep under 20 calls a minute.
const btbSweepSpacing = 3500 * time.Millisecond

// btbAnswer is one wallet's answer, chain names normalized.
type btbAnswer struct {
	verified map[string]bool // chains worth more than $1
	read     map[string]bool // chains the API says it read in full
	listed   map[string]bool // every chain named in the answer
}

func probeBTB(_ string) coverage {
	base := envDefault("BTB_BASE_URL", btbBaseDefault)
	cov := coverage{listed: -1, listedSource: "probe", verified: -1, probed: -1}
	var total time.Duration

	wallets := append([]string{evmTestAddress}, evmProbeAddresses()...)
	for _, p := range chainProbes {
		// Picked by chain, not by shape: Aptos, Starknet, IOTA and Supra
		// addresses look like Sui ones.
		if p.connectionID == "solana" || p.connectionID == "sui-wallet" {
			wallets = append(wallets, p.addr)
		}
	}

	namesByAddr := probeNamesByAddr()
	listed := map[string]bool{}
	verified := map[string]bool{}
	missed := map[string]bool{}
	evmOK := false
	for i, wallet := range wallets {
		if i > 0 {
			time.Sleep(btbSweepSpacing)
		}
		raw, el, err := doCall("btb-finance", "GET", fmt.Sprintf("%s/api/v1/wallets/%s/tokens", base, wallet), nil, nil)
		total += el
		if err != nil {
			recordError("btb-finance", err)
			if isQuotaStatus(httpStatus(err)) {
				// A truncated sweep is not a measurement: keep the
				// previous gauges.
				fmt.Printf("[btb-finance] %v at wallet %d/%d, publishing nothing\n", err, i+1, len(wallets))
				cov.latencyMs = float64(total.Milliseconds())
				return cov
			}
			fmt.Printf("[btb-finance] tokens probe failed for %s: %v\n", wallet, err)
			continue
		}
		ans, perr := parseBTBTokens(raw)
		if perr != nil {
			recordError("btb-finance", perr)
			fmt.Printf("[btb-finance] tokens parse failed for %s: %v\n", wallet, perr)
			continue
		}
		if i == 0 {
			evmOK = true
		}
		for c := range ans.listed {
			listed[c] = true
		}
		for c := range ans.verified {
			verified[c] = true
		}
		// A funded wallet whose target chain was read but came back
		// without a balance is a miss. Chains the API does not read are
		// never debited, same rule as the other vendors.
		for _, n := range namesByAddr[wallet] {
			if ans.read[n] && !ans.verified[n] {
				missed[n] = true
			}
		}
	}

	// The shared EVM wallet carries most chains: without it the count
	// would be an artifact, so the previous gauges stay.
	if evmOK {
		misses := 0
		for n := range missed {
			if !verified[n] {
				misses++
			}
		}
		cov.listed = len(listed)
		cov.verified = len(verified)
		cov.probed = len(verified) + misses
	}
	cov.latencyMs = float64(total.Milliseconds())
	return cov
}

// parseBTBTokens reads one /tokens answer. EVM answers carry chainsRead
// (with skipped or partial set on a chain that was not read in full);
// Solana and Sui answers carry a single top-level chain instead.
func parseBTBTokens(raw []byte) (btbAnswer, error) {
	ans := btbAnswer{verified: map[string]bool{}, read: map[string]bool{}, listed: map[string]bool{}}
	var resp struct {
		Chain  string `json:"chain"`
		Tokens *[]struct {
			Chain string   `json:"chain"`
			USD   *float64 `json:"usd"`
		} `json:"tokens"`
		ChainsRead []struct {
			Chain   string          `json:"chain"`
			Skipped json.RawMessage `json:"skipped"`
			Partial json.RawMessage `json:"partial"`
		} `json:"chainsRead"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return ans, fmt.Errorf("parse tokens: %w", err)
	}
	if resp.Tokens == nil {
		return ans, fmt.Errorf("parse tokens: no tokens field")
	}
	if n := normalizeChainName(resp.Chain); n != "" {
		ans.listed[n] = true
		ans.read[n] = true
	}
	for _, c := range resp.ChainsRead {
		n := normalizeChainName(c.Chain)
		if n == "" {
			continue
		}
		ans.listed[n] = true
		if c.Skipped == nil && c.Partial == nil {
			ans.read[n] = true
		}
	}
	usd := map[string]float64{}
	for _, t := range *resp.Tokens {
		if t.USD != nil {
			usd[normalizeChainName(t.Chain)] += *t.USD
		}
	}
	for n, v := range usd {
		if n != "" && v > verifiedUsdThreshold {
			ans.verified[n] = true
		}
	}
	return ans, nil
}

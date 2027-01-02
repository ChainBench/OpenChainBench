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

	answers := map[string]btbAnswer{}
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
		answers[wallet] = ans
	}

	cov = btbCoverage(answers, probeNamesByAddr())
	cov.latencyMs = float64(total.Milliseconds())
	return cov
}

// btbCoverage merges the answers, keyed by wallet, into the published
// counts. targets maps a probe wallet to the chains it is funded on. The
// shared EVM wallet carries most chains: without its answer every count
// stays unknown, so the previous gauges remain.
func btbCoverage(answers map[string]btbAnswer, targets map[string][]string) coverage {
	cov := coverage{listed: -1, listedSource: "probe", verified: -1, probed: -1}
	if _, ok := answers[evmTestAddress]; !ok {
		return cov
	}
	listed := map[string]bool{}
	verified := map[string]bool{}
	for _, ans := range answers {
		for c := range ans.listed {
			listed[c] = true
		}
		for c := range ans.verified {
			verified[c] = true
		}
	}
	missed := map[string]bool{}
	for wallet, ans := range answers {
		for _, c := range targets[wallet] {
			if ans.read[c] && !verified[c] {
				missed[c] = true
			}
		}
	}
	cov.listed = len(listed)
	cov.verified = len(verified)
	cov.probed = len(verified) + len(missed)
	return cov
}

// parseBTBTokens reads one /tokens answer. EVM answers carry chainsRead
// (with skipped or partial set on a chain that was not read in full);
// Solana and Sui answers carry a single top-level chain instead. The
// answer stops at 100 tokens: when priced ones were left out, a chain may
// be hidden, so none counts as read in full.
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
		TokensOmitted struct {
			USD float64 `json:"usd"`
		} `json:"tokensOmitted"`
	}
	if err := json.Unmarshal(raw, &resp); err != nil {
		return ans, fmt.Errorf("parse tokens: %w", err)
	}
	if resp.Tokens == nil {
		return ans, fmt.Errorf("parse tokens: no tokens field")
	}
	complete := resp.TokensOmitted.USD == 0
	if n := normalizeChainName(resp.Chain); n != "" {
		ans.listed[n] = true
		ans.read[n] = complete
	}
	for _, c := range resp.ChainsRead {
		n := normalizeChainName(c.Chain)
		if n == "" {
			continue
		}
		ans.listed[n] = true
		if complete && c.Skipped == nil && c.Partial == nil {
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

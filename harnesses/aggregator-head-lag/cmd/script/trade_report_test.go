package main

import (
	"testing"
	"time"
)

const (
	signer = "0x9999b0cdd35d7f3b281ba02efc0d228486940515"
	router = "0x13f4ea83d0bd40e75c8222255bc855a974568dd4"
)

func testReport(prices []flexFloat, value flexFloat, maker, venue, side string) tradeReport {
	return newTradeReport(prices, value, flexString{text: maker}, flexString{text: venue}, flexString{text: side})
}

func pancakePeers(at time.Time) []reportObs {
	return []reportObs{
		{aggregator: "okx", at: at, report: testReport([]flexFloat{449.7, 0.9995}, 100, signer, "PancakeSwap V3", "buy")},
		{aggregator: "birdeye", at: at, report: testReport([]flexFloat{449.8}, 100.5, signer, "PancakeSwap", "buy")},
		{aggregator: "metastreams", at: at, report: testReport([]flexFloat{449.6}, 99.8, signer, "pancake_v3", "buy")},
	}
}

func TestTradeVerdictJudge(t *testing.T) {
	now := time.Now()
	cases := []struct {
		name   string
		report tradeReport
		trust  rejection
		want   rejection
	}{
		{"complete", testReport([]flexFloat{450}, 100.2, signer, "PancakeSwap V3", "sell"), "", reportComplete},
		{"stable leg only", testReport([]flexFloat{1.0001}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"volatile leg off by 10%", testReport([]flexFloat{495, 1.0001}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"price 5% low", testReport([]flexFloat{427}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"no price", testReport([]flexFloat{0}, 100.2, signer, "PancakeSwap", "buy"), "", rejectMissingPrice},
		{"no value", testReport([]flexFloat{450}, 0, signer, "PancakeSwap", "buy"), "", rejectMissingValue},
		{"zero address maker", testReport([]flexFloat{450}, 100.2, zeroEVMAddress, "PancakeSwap", "buy"), "", rejectMissingMaker},
		{"no venue", testReport([]flexFloat{450}, 100.2, signer, "", "buy"), "", rejectMissingVenue},
		{"no side", testReport([]flexFloat{450}, 100.2, signer, "PancakeSwap", ""), "", rejectMissingSide},
		{"other venue", testReport([]flexFloat{450}, 100.2, signer, "Uniswap V3", "buy"), "", rejectVenueMismatch},
		{"value off by 5%", testReport([]flexFloat{450}, 105, signer, "PancakeSwap", "buy"), "", rejectValueUncorroborated},
		{"price off by 5%", testReport([]flexFloat{472}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"maker not audited yet", testReport([]flexFloat{450}, 100.2, signer, "PancakeSwap", "buy"), rejectMakerUnverified, rejectMakerUnverified},
		{"maker failed the audit", testReport([]flexFloat{450}, 100.2, router, "PancakeSwap", "buy"), rejectMakerNotSigner, rejectMakerNotSigner},
		{"missing venue reported before maker", testReport([]flexFloat{450}, 100.2, router, "", "buy"), rejectMakerNotSigner, rejectMissingVenue},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			all := append(pancakePeers(now), reportObs{aggregator: "codex", at: now, report: tc.report})
			v := tradeVerdict{venues: []string{"pancake"}, makerTrust: map[string]rejection{"codex": tc.trust}, all: all}
			if got := v.judge("codex", tc.report); got != tc.want {
				t.Errorf("judge = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestPoolVenues(t *testing.T) {
	cases := []struct {
		chain, venue string
		want         bool
	}{
		{"solana", "Orca", true},
		{"solana", "whirlpool", true},
		{"solana", "Raydium CLMM", false},
		{"bnb", "PancakeSwap V3", true},
		{"bnb", "pancake_v3", true},
		{"bnb", "0x5997F796ec35c41F5dABeCED8a1adF5166FEc030", false},
		{"base", "Uniswap V3", true},
		{"base", "Aerodrome CL", false},
		{"robinhood", "uniswap_v3", true},
	}
	for _, tc := range cases {
		t.Run(tc.chain+" "+tc.venue, func(t *testing.T) {
			v := tradeVerdict{venues: poolVenues(tc.chain)}
			if got := v.venueMatches(tc.venue); got != tc.want {
				t.Errorf("venueMatches(%q) on %s = %v, want %v", tc.venue, tc.chain, got, tc.want)
			}
		})
	}
}

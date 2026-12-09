package main

import (
	"testing"
	"time"
)

const (
	signer = "0x9999b0cdd35d7f3b281ba02efc0d228486940515"
	router = "0x13f4ea83d0bd40e75c8222255bc855a974568dd4"
)

func pancakePeers(at time.Time) []reportObs {
	return []reportObs{
		{aggregator: "okx", at: at, report: newTradeReport([]float64{449.7, 0.9995}, 100, signer, "PancakeSwap V3", "buy")},
		{aggregator: "birdeye", at: at, report: newTradeReport([]float64{449.8}, 100.5, signer, "PancakeSwap", "buy")},
		{aggregator: "metastreams", at: at, report: newTradeReport([]float64{449.6}, 99.8, signer, "pancake_v3", "buy")},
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
		{"complete", newTradeReport([]float64{450}, 100.2, signer, "PancakeSwap V3", "sell"), "", reportComplete},
		{"stable leg only", newTradeReport([]float64{1.0001}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"volatile leg off by 10%", newTradeReport([]float64{495, 1.0001}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"price 5% low", newTradeReport([]float64{427}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"no price", newTradeReport([]float64{0}, 100.2, signer, "PancakeSwap", "buy"), "", rejectMissingPrice},
		{"no value", newTradeReport([]float64{450}, 0, signer, "PancakeSwap", "buy"), "", rejectMissingValue},
		{"zero address maker", newTradeReport([]float64{450}, 100.2, zeroEVMAddress, "PancakeSwap", "buy"), "", rejectMissingMaker},
		{"no venue", newTradeReport([]float64{450}, 100.2, signer, "", "buy"), "", rejectMissingVenue},
		{"no side", newTradeReport([]float64{450}, 100.2, signer, "PancakeSwap", ""), "", rejectMissingSide},
		{"other venue", newTradeReport([]float64{450}, 100.2, signer, "Uniswap V3", "buy"), "", rejectVenueMismatch},
		{"value off by 5%", newTradeReport([]float64{450}, 105, signer, "PancakeSwap", "buy"), "", rejectValueUncorroborated},
		{"price off by 5%", newTradeReport([]float64{472}, 100.2, signer, "PancakeSwap", "buy"), "", rejectPriceUncorroborated},
		{"maker not audited yet", newTradeReport([]float64{450}, 100.2, signer, "PancakeSwap", "buy"), rejectMakerUnverified, rejectMakerUnverified},
		{"maker failed the audit", newTradeReport([]float64{450}, 100.2, router, "PancakeSwap", "buy"), rejectMakerNotSigner, rejectMakerNotSigner},
		{"missing venue reported before maker", newTradeReport([]float64{450}, 100.2, router, "", "buy"), rejectMakerNotSigner, rejectMissingVenue},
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

func TestPoolVenuesAcceptTheDEXOfEachBenchPool(t *testing.T) {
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

package main

import (
	"testing"
)

func TestHolosolProviderEndpointsAndBudget(t *testing.T) {
	t.Setenv("RPC_KEYED_CHAINS", "")
	t.Setenv("RPC_KEYED_URL_HOLOSOL_SOLANA", "https://holosol.xyz/s/hs_test_example")
	t.Setenv("RPC_KEYED_URL_HOLOSOL_ETHEREUM", "https://holosol.xyz/s/hs_test_example/evm/ethereum")
	t.Setenv("RPC_KEYED_URL_HOLOSOL_BASE", "https://holosol.xyz/s/hs_test_example/evm/base")
	t.Setenv("RPC_KEYED_URL_HOLOSOL_ROBINHOOD", "https://holosol.xyz/s/hs_test_example/evm/robinhood")
	t.Setenv("RPC_KEYED_URL_HOLOSOL_HYPERLIQUID", "https://holosol.xyz/s/hs_test_example/evm/hyperevm")

	eps := endpoints()
	found := map[string]Endpoint{}
	for _, ep := range eps {
		if ep.Provider == "holosol" {
			found[ep.Chain] = ep
		}
	}

	want := map[string]string{
		"solana":      "solana",
		"ethereum":    "evm",
		"base":        "evm",
		"robinhood":   "evm",
		"hyperliquid": "evm",
	}
	for chain, kind := range want {
		ep, ok := found[chain]
		if !ok {
			t.Fatalf("expected holosol endpoint for chain %q", chain)
		}
		if ep.Kind != kind {
			t.Fatalf("chain %q: got kind %q, want %q", chain, ep.Kind, kind)
		}
	}

	if got := budgetFor("holosol"); got != 600_000 {
		t.Fatalf("budgetFor(holosol) = %d, want 600000", got)
	}
}

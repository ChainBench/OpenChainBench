package main

import "testing"

// The keyed Willow endpoint resolves under its own slug, never "willow": the
// public cohort's queries select provider="willow" with no tier label, so a
// keyed series under that name would be averaged into the keyless row.
func TestWillowKeyedEndpointsAndBudget(t *testing.T) {
	t.Setenv("RPC_KEYED_CHAINS", "")
	want := []string{"ethereum", "base", "arbitrum", "bnb", "polygon", "robinhood"}
	for env, id := range map[string]string{
		"ETHEREUM": "1", "BASE": "8453", "ARBITRUM": "42161", "BNB": "56", "POLYGON": "137", "ROBINHOOD": "4663",
	} {
		t.Setenv("RPC_KEYED_URL_WILLOWKEYED_"+env, "https://rpc.example/v1/rpc/"+id+"/test_key")
	}

	found := map[string]Endpoint{}
	for _, ep := range endpoints() {
		if ep.Provider == "willow" {
			t.Fatalf("keyed endpoint registered as %q, the keyless row's slug", ep.Provider)
		}
		if ep.Provider == "willowkeyed" {
			found[ep.Chain] = ep
		}
	}
	for _, chain := range want {
		if ep, ok := found[chain]; !ok || ep.Kind != "evm" {
			t.Fatalf("chain %q: got %+v (found %v), want an evm endpoint", chain, ep.Kind, ok)
		}
	}
	if len(found) != len(want) {
		t.Fatalf("got %d chains, want %d", len(found), len(want))
	}
	if got := budgetFor("willowkeyed"); got != 600_000 {
		t.Fatalf("budgetFor(willowkeyed) = %d, want 600000", got)
	}
}

package main

import (
	"net/http"
	"net/http/httptest"
	"sort"
	"testing"
)

// ─── CoinStats ──────────────────────────────────────────────────────

func TestParseCoinStatsBlockchains(t *testing.T) {
	fixture := `[
		{"name":"Ethereum","connectionId":"ethereum","chain":"ethereum"},
		{"name":"Solana","connectionId":"solana","chain":"solana"},
		{"name":"Bitcoin","connectionId":"bitcoin","chain":"bitcoin"},
		{"name":"Broken row"}
	]`
	n, chainOf, err := parseCoinStatsBlockchains([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if n != 3 {
		t.Fatalf("listed = %d, want 3 (row without connectionId must not count)", n)
	}
	if chainOf["solana"] != "solana" {
		t.Fatalf("chainOf[solana] = %q, want solana", chainOf["solana"])
	}
}

func TestParseCoinStatsBlockchainsBadShape(t *testing.T) {
	if _, _, err := parseCoinStatsBlockchains([]byte(`{"error":"nope"}`)); err == nil {
		t.Fatal("expected error on non-array shape")
	}
}

func TestCountDeduped(t *testing.T) {
	sweep := map[string]bool{"celo": true, "arbitrum-one": true}
	probes := map[string]bool{
		"celo-wallet":    true, // chain key already in sweep -> no double count
		"solana":         true, // distinct chain
		"terra-wallet":   true, // shares chain key with terra-wallet-2 but
		"terra-wallet-2": true, // distinct networks -> both count
		"mystery-wallet": true, // unknown connectionId -> counts as-is
	}
	chainOf := map[string]string{
		"celo-wallet":    "celo",
		"solana":         "solana",
		"terra-wallet":   "terra",
		"terra-wallet-2": "terra",
	}
	if got := countDeduped(sweep, probes, chainOf); got != 6 {
		t.Fatalf("countDeduped = %d, want 6 (2 sweep + 4 probes, celo deduped)", got)
	}
}

func TestParseCoinStatsMultiBalances(t *testing.T) {
	fixture := `[
		{"blockchain":"ethereum","balances":[
			{"coinId":"ethereum","amount":1.5,"price":3000},
			{"coinId":"dust","amount":0.000001,"price":0.01}
		]},
		{"blockchain":"polygon","balances":[
			{"coinId":"spam-token","amount":9999,"price":0.00001}
		]},
		{"blockchain":"nopriced","balances":[
			{"coinId":"weird","amount":42}
		]},
		{"blockchain":"empty","balances":[]}
	]`
	chains, err := parseCoinStatsMultiBalances([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	sort.Strings(chains)
	// ethereum: $4500 > $1 -> verified.
	// polygon: $0.09 -> not verified.
	// nopriced: no USD anywhere but amount > 0 -> verified.
	// empty: nothing -> not verified.
	want := []string{"ethereum", "nopriced"}
	if len(chains) != len(want) {
		t.Fatalf("chains = %v, want %v", chains, want)
	}
	for i := range want {
		if chains[i] != want[i] {
			t.Fatalf("chains = %v, want %v", chains, want)
		}
	}
}

func TestParseCoinStatsSingleBalance(t *testing.T) {
	verified, err := parseCoinStatsSingleBalance([]byte(
		`[{"coinId":"bitcoin","amount":248000,"price":100000}]`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !verified {
		t.Fatal("high-value balance should verify")
	}

	verified, err = parseCoinStatsSingleBalance([]byte(
		`[{"coinId":"bitcoin","amount":0.0000001,"price":100000}]`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if verified {
		t.Fatal("$0.01 of dust must not verify")
	}

	verified, err = parseCoinStatsSingleBalance([]byte(`[]`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if verified {
		t.Fatal("empty balance list must not verify")
	}
}

// ─── Zerion ─────────────────────────────────────────────────────────

func TestParseZerionChains(t *testing.T) {
	fixture := `{"links":{"self":"https://api.zerion.io/v1/chains/"},"data":[
		{"type":"chains","id":"ethereum","attributes":{"name":"Ethereum"}},
		{"type":"chains","id":"base","attributes":{"name":"Base"}},
		{"type":"chains","id":"arbitrum","attributes":{"name":"Arbitrum"}}
	]}`
	n, ids, err := parseZerionChains([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !ids["ethereum"] {
		t.Fatal("normalized id set must contain ethereum")
	}
	if n != 3 {
		t.Fatalf("listed = %d, want 3", n)
	}
}

func TestParseZerionPortfolio(t *testing.T) {
	fixture := `{"data":{"type":"portfolio","id":"perf","attributes":{
		"positions_distribution_by_type":{"wallet":123.0},
		"positions_distribution_by_chain":{
			"ethereum":1250000.55,
			"base":42.0,
			"polygon":0.20,
			"scroll":0
		}
	}}}`
	chains, err := parseZerionPortfolio([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// ethereum + base clear $1; polygon (=$0.20) and scroll (=$0) do not.
	if len(chains) != 2 {
		t.Fatalf("verified = %v, want [base ethereum]", chains)
	}
	sort.Strings(chains)
	if chains[0] != "base" || chains[1] != "ethereum" {
		t.Fatalf("chains = %v, want [base ethereum]", chains)
	}
}

// ─── Zapper ─────────────────────────────────────────────────────────

func TestParseZapperPortfolio(t *testing.T) {
	fixture := `{"data":{"portfolioV2":{"tokenBalances":{"byNetwork":{"edges":[
		{"node":{"network":{"name":"Ethereum","slug":"ethereum","chainId":1},"balanceUSD":345678.12}},
		{"node":{"network":{"name":"Base","slug":"base","chainId":8453},"balanceUSD":12.5}},
		{"node":{"network":{"name":"Degen","slug":"degen","chainId":666666666},"balanceUSD":0.03}},
		{"node":{"network":{"name":"Base","slug":"base","chainId":8453},"balanceUSD":99.0}}
	]}}}}}`
	listed, verified, err := parseZapperPortfolio([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// 3 distinct networks visible (base deduped), 2 above $1.
	if listed != 3 {
		t.Fatalf("listed = %d, want 3", listed)
	}
	if verified != 2 {
		t.Fatalf("verified = %d, want 2", verified)
	}
}

func TestParseZapperPortfolioGraphQLError(t *testing.T) {
	fixture := `{"errors":[{"message":"Cannot query field \"bogus\" on type \"PortfolioV2\""}],"data":null}`
	if _, _, err := parseZapperPortfolio([]byte(fixture)); err == nil {
		t.Fatal("expected error when GraphQL returns an errors array")
	}
}

// ─── Mobula ─────────────────────────────────────────────────────────

func TestParseMobulaBlockchainsWrapped(t *testing.T) {
	fixture := `{"data":[{"name":"Ethereum"},{"name":"Base"},{"name":"Solana"},{"name":"Bitcoin"}]}`
	n, _, err := parseMobulaBlockchains([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if n != 4 {
		t.Fatalf("listed = %d, want 4", n)
	}
}

func TestParseMobulaBlockchainsBareArray(t *testing.T) {
	fixture := `[{"name":"Ethereum"},{"name":"Base"}]`
	n, rows, err := parseMobulaBlockchains([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if n != 2 {
		t.Fatalf("listed = %d, want 2", n)
	}
	if len(rows) != 2 || rows[0].Name != "Ethereum" {
		t.Fatalf("rows = %v, want raw catalog names", rows)
	}
}

func TestParseMobulaBlockchainsBadShape(t *testing.T) {
	if _, _, err := parseMobulaBlockchains([]byte(`"nope"`)); err == nil {
		t.Fatal("expected error on unexpected shape")
	}
}

func TestParseMobulaPortfolio(t *testing.T) {
	fixture := `{"data":{"total_wallet_balance":123456.78,"assets":[
		{"asset":{"symbol":"ETH"},"price":3000,
		 "cross_chain_balances":{
			"Ethereum":{"balance":10.5,"chainId":"evm:1"},
			"Base":{"balance":0.0001,"chainId":"evm:8453"},
			"Arbitrum":{"balance":2.0,"balanceUSD":6000,"chainId":"evm:42161"}
		 }},
		{"asset":{"symbol":"OBSCURE"},"price":0,
		 "cross_chain_balances":{
			"WeirdChain":{"balance":5.0}
		 }},
		{"asset":{"symbol":"USDC"},"price":1,
		 "cross_chain_balances":{
			"Base":{"balance":250.0,"chainId":"evm:8453"}
		 }}
	]}}`
	chains, err := parseMobulaPortfolio([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	sort.Strings(chains)
	// Ethereum: 10.5*3000 > $1. Base: dust on ETH but $250 USDC on the
	// later asset -> verified. Arbitrum: explicit balanceUSD. WeirdChain:
	// no pricing anywhere + amount > 0 -> verified via native fallback.
	want := []string{"Arbitrum", "Base", "Ethereum", "WeirdChain"}
	if len(chains) != len(want) {
		t.Fatalf("chains = %v, want %v", chains, want)
	}
	for i := range want {
		if chains[i] != want[i] {
			t.Fatalf("chains = %v, want %v", chains, want)
		}
	}
}

// ─── Moralis ────────────────────────────────────────────────────────

func TestParseMoralisNetWorth(t *testing.T) {
	fixture := `{"total_networth_usd":"4507.10","chains":[
		{"chain":"eth","networth_usd":"4500.00"},
		{"chain":"polygon","networth_usd":"0.09"},
		{"chain":"base","networth_usd":"7.01"},
		{"chain":"eth","networth_usd":"4500.00"},
		{"chain":"cronos","networth_usd":"not-a-number"}
	],"unsupported_chain_ids":["0xdead"],"unavailable_chains":[]}`
	listed, verified, err := parseMoralisNetWorth([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// eth deduped; unsupported candidates never echo back into chains.
	if listed != 4 {
		t.Fatalf("listed = %d, want 4", listed)
	}
	// eth + base clear $1; polygon is dust; cronos value unparseable.
	if verified != 2 {
		t.Fatalf("verified = %d, want 2", verified)
	}
}

func TestParseMoralisNetWorthBadShape(t *testing.T) {
	if _, _, err := parseMoralisNetWorth([]byte(`{"message":"invalid key"}`)); err == nil {
		t.Fatal("expected error on missing chains array")
	}
}

func TestParseMoralisSolPortfolio(t *testing.T) {
	ok, err := parseMoralisSolPortfolio([]byte(
		`{"nativeBalance":{"solana":"12.5","lamports":"12500000000"},"tokens":[]}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !ok {
		t.Fatal("native amount > 0 should verify")
	}

	ok, err = parseMoralisSolPortfolio([]byte(
		`{"nativeBalance":{"solana":"0"},"tokens":[{"amount":"250.0"}]}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !ok {
		t.Fatal("token amount > 0 should verify")
	}

	ok, err = parseMoralisSolPortfolio([]byte(
		`{"nativeBalance":{"solana":"0"},"tokens":[]}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ok {
		t.Fatal("empty portfolio must not verify")
	}
}

func TestParseMoralisNativeBalance(t *testing.T) {
	ok, err := parseMoralisNativeBalance([]byte(`{"balance":"141326813691128959308262"}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !ok {
		t.Fatal("positive wei balance should verify")
	}

	ok, err = parseMoralisNativeBalance([]byte(`{"balance":"0"}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if ok {
		t.Fatal("zero balance must not verify")
	}

	if _, err := parseMoralisNativeBalance([]byte(`{"message":"nope"}`)); err == nil {
		t.Fatal("expected error on missing balance field")
	}
}

// ─── BTB Finance ────────────────────────────────────────────────────

func TestParseBTBTokensEVM(t *testing.T) {
	fixture := `{"wallet":"0xabc","totalUsd":101.3,"tokens":[
		{"chain":"ethereum","symbol":"ETH","usd":60.5},
		{"chain":"base","symbol":"USDC","usd":0.7},
		{"chain":"base","symbol":"ETH","usd":0.6},
		{"chain":"celo","symbol":"CELO","usd":0.4},
		{"chain":"ink","symbol":"XYZ","usd":null}
	],"chainsRead":[
		{"chainId":1,"chain":"ethereum","partial":"token index did not answer"},
		{"chainId":8453,"chain":"base"},
		{"chainId":42220,"chain":"celo"},
		{"chainId":57073,"chain":"ink","skipped":"node did not answer"}
	]}`
	ans, err := parseBTBTokens([]byte(fixture))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	// base clears $1 only as a sum; celo ($0.40) and ink (no price) do not.
	if len(ans.verified) != 2 || !ans.verified["ethereum"] || !ans.verified["base"] {
		t.Fatalf("verified = %v, want ethereum and base", ans.verified)
	}
	if len(ans.listed) != 4 {
		t.Fatalf("listed = %v, want 4 chains", ans.listed)
	}
	// A skipped or partial chain is not a definitive answer.
	if len(ans.read) != 2 || !ans.read["base"] || !ans.read["celo"] {
		t.Fatalf("read = %v, want base and celo", ans.read)
	}
}

func TestParseBTBTokensSingleChain(t *testing.T) {
	ans, err := parseBTBTokens([]byte(`{"chain":"Solana","tokens":[{"chain":"Solana","symbol":"SOL","usd":12}]}`))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !ans.verified["solana"] || !ans.read["solana"] || len(ans.listed) != 1 {
		t.Fatalf("got %+v, want solana verified, read and listed", ans)
	}
}

func TestParseBTBTokensBadShape(t *testing.T) {
	if _, err := parseBTBTokens([]byte(`{"error":"nope"}`)); err == nil {
		t.Fatal("expected error when tokens is missing")
	}
}

func TestParseBTBTokensOmitted(t *testing.T) {
	cases := []struct {
		name, omitted string
		read          bool
	}{
		{"priced tokens left out", `{"count":12,"usd":340.5}`, false},
		{"only unpriced tokens left out", `{"count":12,"usd":0}`, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ans, err := parseBTBTokens([]byte(`{"tokens":[],"chainsRead":[{"chain":"celo"}],"tokensOmitted":` + c.omitted + `}`))
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if ans.read["celo"] != c.read || !ans.listed["celo"] {
				t.Fatalf("read = %v, listed = %v, want read %v and listed", ans.read, ans.listed, c.read)
			}
		})
	}
}

func TestBTBCoverage(t *testing.T) {
	set := func(names ...string) map[string]bool {
		out := map[string]bool{}
		for _, n := range names {
			out[n] = true
		}
		return out
	}
	shared := btbAnswer{verified: set("ethereum"), read: set("ethereum", "celo"), listed: set("ethereum", "celo", "ink")}
	targets := map[string][]string{"celoWallet": {"celo"}, "inkWallet": {"ink"}}
	cases := []struct {
		name                     string
		answers                  map[string]btbAnswer
		listed, verified, probed int
	}{
		{"shared wallet missing", map[string]btbAnswer{"celoWallet": {verified: set("celo")}}, -1, -1, -1},
		{"no target wallet", map[string]btbAnswer{evmTestAddress: shared}, 3, 1, 1},
		{"target read without a balance", map[string]btbAnswer{evmTestAddress: shared, "celoWallet": {read: set("celo")}}, 3, 1, 2},
		{"target not read in full", map[string]btbAnswer{evmTestAddress: shared, "inkWallet": {listed: set("ink")}}, 3, 1, 1},
		{"miss covered by another wallet", map[string]btbAnswer{
			evmTestAddress: shared,
			"celoWallet":   {read: set("celo")},
			"inkWallet":    {verified: set("ink", "celo"), read: set("ink", "celo")},
		}, 3, 3, 3},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := btbCoverage(c.answers, targets)
			if got.listed != c.listed || got.verified != c.verified || got.probed != c.probed {
				t.Fatalf("got %+v, want listed %d verified %d probed %d", got, c.listed, c.verified, c.probed)
			}
		})
	}
}

func TestProbeBTBRateLimitedMidSweep(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		if calls > 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_, _ = w.Write([]byte(`{"tokens":[{"chain":"ethereum","usd":50}],"chainsRead":[{"chain":"ethereum"}]}`))
	}))
	defer srv.Close()
	t.Setenv("BTB_BASE_URL", srv.URL)

	got := probeBTB("")
	if got.listed != -1 || got.verified != -1 || got.probed != -1 {
		t.Fatalf("got %+v, want nothing to publish", got)
	}
	if calls != 2 {
		t.Fatalf("calls = %d, want the sweep to stop at the 429", calls)
	}
}

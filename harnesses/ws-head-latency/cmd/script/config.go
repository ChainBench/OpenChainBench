package main

import (
	"os"
	"strings"
)

// Endpoint is one (provider, chain) WebSocket subscription. Each entry
// gets its own goroutine holding a persistent connection; the arrival
// timestamps from every endpoint on the same chain are pooled by the
// per-chain cohort (see cohort.go logic in evm_ws.go / solana_ws.go and
// the shared aggregator below).
type Endpoint struct {
	Provider string
	Chain    string // ethereum | base | solana
	Kind     string // "evm" (eth_subscribe newHeads) | "solana" (slotSubscribe)
	URL      string
}

// endpoints is the source of truth for the measured cohort. All default
// URLs are public and keyless, verified live at harness inception:
//
//	publicnode: ethereum / base / solana all push events
//	drpc:       ethereum verified; base + solana declared and allowed to
//	            fail at runtime (per-connection reconnect loop degrades
//	            gracefully, never crashes the process)
//	tenderly:   ethereum only (no keyless base/solana WS)
//
// Optional keyed providers are appended from env vars so contributor
// keys can widen the cohort without a rebuild. Every default URL is
// also env-overridable via WS_URL_<PROVIDER>_<CHAIN>.
func endpoints() []Endpoint {
	eps := []Endpoint{
		{Provider: "publicnode", Chain: "ethereum", Kind: "evm", URL: envDefault("WS_URL_PUBLICNODE_ETHEREUM", "wss://ethereum-rpc.publicnode.com")},
		{Provider: "publicnode", Chain: "base", Kind: "evm", URL: envDefault("WS_URL_PUBLICNODE_BASE", "wss://base-rpc.publicnode.com")},
		{Provider: "publicnode", Chain: "solana", Kind: "solana", URL: envDefault("WS_URL_PUBLICNODE_SOLANA", "wss://solana-rpc.publicnode.com")},
		{Provider: "drpc", Chain: "ethereum", Kind: "evm", URL: envDefault("WS_URL_DRPC_ETHEREUM", "wss://eth.drpc.org")},
		{Provider: "drpc", Chain: "base", Kind: "evm", URL: envDefault("WS_URL_DRPC_BASE", "wss://base.drpc.org")},
		{Provider: "drpc", Chain: "solana", Kind: "solana", URL: envDefault("WS_URL_DRPC_SOLANA", "wss://solana.drpc.org")},
		{Provider: "tenderly", Chain: "ethereum", Kind: "evm", URL: envDefault("WS_URL_TENDERLY_ETHEREUM", "wss://mainnet.gateway.tenderly.co")},
		{Provider: "onfinality", Chain: "ethereum", Kind: "evm", URL: envDefault("WS_URL_ONFINALITY_ETHEREUM", "wss://eth.api.onfinality.io/public-ws")},
		{Provider: "solana", Chain: "solana", Kind: "solana", URL: envDefault("WS_URL_SOLANALABS_SOLANA", "wss://api.mainnet-beta.solana.com")},
	}
	// Keyed providers were removed on 2026-12-08. They were only ever wired
	// up on Robinhood Chain (Chainstack / Quicknode / Alchemy), where each
	// newHeads subscription pushed ~35k notifications an hour per provider
	// per region against a metered key, and no ws-head bench displays them
	// (benches 081/087/088 rank the public cohort only). The cohort is
	// keyless again; add a keyed slot back here if a bench ever shows it.
	return eps
}

func envDefault(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

// listenAddr defaults to :2112, the OCB harness convention (scraped by
// the shared Prometheus). LISTEN_ADDR overrides for local runs so a dev
// copy doesn't collide with a deployed harness.
func listenAddr() string {
	return envDefault("LISTEN_ADDR", ":2112")
}

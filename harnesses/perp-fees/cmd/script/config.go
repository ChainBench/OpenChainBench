package main

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

type Config struct {
	Venues      []VenueConfig
	Interval    time.Duration
	NotionalUSD float64
	ArbitrumRPC string
	BSCRPC      string
}

// venueDef pairs a venue with the assets it supports natively.
type venueDef struct {
	slug    string
	display string
	assets  []string
}

func loadConfig() *Config {
	notional := 1000.0
	if v := os.Getenv("PERP_NOTIONAL_USD"); v != "" {
		if n, err := strconv.ParseFloat(v, 64); err == nil && n > 0 {
			notional = n
		}
	}

	// HYPE joined on 2026-10-21, on the six venues that list it as a perp.
	// Checked at each venue's own endpoint rather than by substring, because
	// Paradex matches "HYPE" on an option symbol
	// (HYPE-USD-22OCT26-65-C, asset_kind OPTION) and is not a HYPE perp venue.
	// Also absent: Gains, whose diamond carries no HYPE pair at all (470 pair
	// indices scanned, zero matches), so findGainsPair would fail every tick.
	// GMX v2 joined on 2026-10-22. It lists two HYPE markets and gmxMarkets
	// takes one address per asset; the pick and the numbers behind it are in
	// gmx.go next to the address.
	// Still absent: Polymarket and Ondo, both unverified. Polymarket's hosts
	// failed TLS hostname validation from here and Ondo only matched on a
	// substring, which is the evidence Paradex also had.
	defs := []venueDef{
		{slug: "hyperliquid", display: "Hyperliquid", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		{slug: "dydx", display: "dYdX v4", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		{slug: "lighter", display: "Lighter", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		// GMX v2 has separate market addresses per asset; the gmx fetcher
		// maps asset → market address (gmxMarkets in gmx.go), verified
		// against gmxinfra /markets/info.
		{slug: "gmx", display: "GMX v2", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		// Ours v1 on BNB Smart Chain (chainId 56) — Pyth 50x perpetual markets
		// with OI-balancing default fee mode (0.02% balancing / 0.035% standard).
		{slug: "ours", display: "Ours", assets: []string{"ETH", "BTC", "SOL"}},
		// Gains v8 on Arbitrum — reads fees on-chain via Arbitrum RPC. Pair index
		// for each asset is discovered by scanning the diamond's
		// `pairs(N)` slot for the asset/USD name match (findGainsPair in
		// gains.go).
		{slug: "gains", display: "Gains", assets: []string{"ETH", "BTC", "SOL"}},
		// Polymarket perps (2026-07-08 launch): public info API, base fee
		// tier taker 4 bps. ETH/BTC/SOL all listed at launch.
		{slug: "polymarket", display: "Polymarket", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "paradex", display: "Paradex", assets: []string{"ETH", "BTC", "SOL"}},
		// Extended's taker fee is documented (2.5 bps), not API-exposed;
		// disclosed in the spec formula.
		{slug: "extended", display: "Extended", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		// Aster (BSC-based, Binance-style REST). Public depth endpoint
		// used for the walk; taker fee (5 bps, docs.asterdex.com) is
		// hardcoded because no fee schedule API is published — disclosed
		// in the spec formula.
		{slug: "aster", display: "Aster", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		// Ondo Perps (SGX off-chain matching, custody on Ethereum and
		// Arbitrum). Taker fee and hourly funding from the contract row,
		// depth endpoint (10 levels per side) for the walk.
		{slug: "ondo", display: "Ondo Perps", assets: []string{"ETH", "BTC", "SOL"}},
		// edgeX (offchain CLOB perp DEX). Public depth endpoint keyed by
		// contractId (map hardcoded after a one-time getMetaData lookup);
		// taker fee (3.8 bps, edgex-1.gitbook.io) hardcoded because no
		// public fee schedule API — disclosed in the spec formula.
		{slug: "edgex", display: "edgeX", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		{slug: "variational", display: "Variational", assets: []string{"ETH", "BTC", "SOL", "HYPE"}},
		{slug: "binance", display: "Binance", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "bybit", display: "Bybit", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "okx", display: "OKX", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "bitget", display: "Bitget", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "mexc", display: "MEXC", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "gate", display: "Gate", assets: []string{"ETH", "BTC", "SOL"}},
		{slug: "kucoin", display: "KuCoin", assets: []string{"ETH", "BTC", "SOL"}},
	}

	venues := make([]VenueConfig, 0, len(defs)*3)
	for _, d := range defs {
		for _, a := range d.assets {
			venues = append(venues, VenueConfig{
				Slug:        d.slug,
				Display:     d.display,
				Asset:       a,
				NotionalUSD: notional,
			})
		}
	}

	c := &Config{
		Interval:    5 * time.Minute,
		NotionalUSD: notional,
		ArbitrumRPC: "https://arb1.arbitrum.io/rpc",
		BSCRPC:      "https://bsc-dataseed.binance.org",
		Venues:      venues,
	}
	if v := os.Getenv("RPC_ARBITRUM"); v != "" {
		c.ArbitrumRPC = v
	}
	if v := os.Getenv("RPC_BSC"); v != "" {
		c.BSCRPC = v
	}

	if v := os.Getenv("REFRESH_INTERVAL_SECONDS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 30 {
			c.Interval = time.Duration(n) * time.Second
		}
	}

	fmt.Printf("Config: %d venue×asset pairs, refresh=%v, notional=$%.0f\n", len(c.Venues), c.Interval, c.NotionalUSD)
	for _, v := range c.Venues {
		fmt.Printf("  %-12s %s\n", v.Slug+"/"+v.Asset, v.Display)
	}
	return c
}

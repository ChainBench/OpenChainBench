package main

import "context"

// buildRoutes is the one list of probed routes. Every entry is documented,
// with its verdict and sources, in docs/methodology/privacy-routes.md; a
// route that is "manual" or "dropped" there has no code here.
func buildRoutes(cfg *Config) ([]Route, []BookRoute, []ZecAddressProber, []func(context.Context, *RefSnapshot)) {
	var routes []Route
	var books []BookRoute
	var zec []ZecAddressProber
	var extras []func(context.Context, *RefSnapshot)
	add := func(r Route) {
		if cfg.OnlyRoutes != nil && !cfg.OnlyRoutes[r.Slug()] {
			return
		}
		routes = append(routes, r)
		if b, ok := r.(BookRoute); ok {
			books = append(books, b)
		}
		if z, ok := r.(ZecAddressProber); ok {
			zec = append(zec, z)
		}
	}
	// No account: atomic swaps and P2P.
	add(&Eigenwallet{})
	add(&BasicSwap{})
	add(&RetoSwap{})
	// No account: instant exchanges with a keyless quote API.
	add(&BitcoinVN{})
	add(&ChangeNOW{})
	add(&Exolix{})
	add(&Wagyu{})
	add(&Godex{})
	add(&FixedFloat{})
	// No account: cross-chain protocols.
	add(&THORChain{})
	add(&Maya{})
	// NEAR Intents confirmed on 2026-12-24 that OpenChainBench may benchmark
	// 1Click; ENABLE_ONECLICK=0 turns it off.
	if env("ENABLE_ONECLICK", "1") != "0" {
		add(&OneClick{jwt: cfg.OneClickJWT, evm: cfg.EvmDestination})
	}
	// Account: order books.
	for _, v := range []*BookVenue{newKraken(), newBitfinex(), newWhitebit(), newHitbtc(), newBinance(), newBitget(), newGemini(),
		newHtx(), newMexc(), newGate(), newCoinbase(), newOkx(), newKucoin(), newPoloniex()} {
		add(v)
	}
	extras = append(extras, thorXmrSteps, wrappedGaps)
	return routes, books, zec, extras
}

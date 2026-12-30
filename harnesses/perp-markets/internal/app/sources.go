package app

import (
	"net/http"

	"github.com/mobula/perp-markets/internal/collect"
	"github.com/mobula/perp-markets/internal/venue"
)

func sources(client *http.Client, upstream Upstream) []collect.Source {
	return []collect.Source{
		collect.Reference(venue.NewHyperliquid(
			client, upstream("hyperliquid", "https://api.hyperliquid.xyz"),
		)),
		collect.Reference(venue.NewBinance(
			client, upstream("binance", "https://fapi.binance.com"),
		)),
		collect.Reference(venue.NewBybit(client, upstream("bybit", "https://api.bybit.com"))),
		venue.NewLighter(client, upstream("lighter", "https://mainnet.zklighter.elliot.ai")),
		venue.NewDydx(client, upstream("dydx", "https://indexer.dydx.trade")),
		venue.NewParadex(client, upstream("paradex", "https://api.prod.paradex.trade")),
		venue.NewAster(client, upstream("aster", "https://fapi.asterdex.com")),
		collect.Reference(venue.NewExtended(
			client, upstream("extended", "https://api.starknet.extended.exchange"),
		)),
		venue.NewOrderly(client, upstream("orderly", "https://api-evm.orderly.org")),
		collect.Reference(venue.NewBackpack(
			client, upstream("backpack", "https://api.backpack.exchange"),
		)),
		collect.Reference(venue.NewOKX(client, upstream("okx", "https://www.okx.com"))),
		collect.Reference(venue.NewBitget(client, upstream("bitget", "https://api.bitget.com"))),
		collect.Reference(venue.NewGate(client, upstream("gate", "https://api.gateio.ws"))),
		collect.Reference(venue.NewKuCoin(
			client, upstream("kucoin", "https://api-futures.kucoin.com"),
		)),
		venue.NewMEXC(client, upstream("mexc", "https://contract.mexc.com")),
		venue.NewGains(
			client,
			upstream("gains", "https://backend-arbitrum.gains.trade"),
			upstream("gains-pricing", "https://backend-pricing.eu.gains.trade"),
		),
		venue.NewGMX(client, upstream("gmx", "https://arbitrum.gmxapi.io/v1")),
		venue.NewOstium(
			client,
			upstream("ostium", "https://builder.prod.bedrock.ostium.io/v1/subgraph/gn"),
			upstream(
				"ostium-prices",
				"https://metadata-backend.prod.bedrock.ostium.io/PricePublish/latest-prices",
			),
		),
		venue.NewJupiter(client, upstream("jupiter", "https://perps-api.jup.ag/v1")),
	}
}

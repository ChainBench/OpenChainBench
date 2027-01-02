# perp-fees harness

Source for OpenChainBench bench [`perp-fees`](https://openchainbench.com/benchmarks/perp-fees). Measures the all-in cost (in bps) to open a $1,000 ETH long 10x perpetual futures position on each venue: taker fee + half-spread + price impact.

Exposes Prometheus metrics on `:2112/metrics`.

## Venues tracked

| Venue | Source |
|---|---|
| Hyperliquid | `POST /info` orderbook + userFees + funding |
| dYdX v4 | indexer orderbook + perpetualMarkets funding + Cosmos REST fee tier |
| GMX v2 (Arbitrum) | Subsquid GraphQL position fee factors (positive and negative impact) + gmxinfra REST oracle prices + Reader `getExecutionPrice` for spread and impact |
| Lighter | `/orderBookDetails` taker fee + `/orderBookOrders` orderbook walk |
| Gains (v8 on Arbitrum) | `eth_call` on the on-chain fee oracle + cumulative-volume price impact |
| Ours (BNB Chain) | `quote_perp_routes` for the oracle bid/ask, fee mode and remaining capacity + Reader `getExecutionPrice` for spread and impact + `/api/v1/markets` funding |
| Binance, Bybit, OKX, Bitget, MEXC, Gate, KuCoin (CEX) | Public order book of the USDT-margined perpetual, contracts converted with each instrument's contract size; taker fee from the public contract row (Bitget, MEXC, KuCoin) or the documented base tier (Binance, Bybit, OKX, Gate) |

Cadence: every 5 minutes, in parallel across all venues. Failed scrapes leave the previous gauge in place and increment `perp_fees_fetch_errors_total`.

## Metrics

```
perp_fees_all_in_bps{venue, chain}              gauge — total cost (taker + spread)
perp_fees_taker_fee_bps{venue, chain}           gauge — taker fee component
perp_fees_spread_bps{venue, chain}              gauge — half-spread component
perp_fees_fetch_errors_total{venue, chain}      counter
perp_fees_last_refresh_timestamp_seconds{venue, chain}  gauge
perp_fees_health{venue, chain}                  gauge — 1 if last scrape succeeded
```

## Run locally

```bash
go run ./cmd/script        # binds :2112
# or
docker build -t perp-fees .
docker run -p 2112:2112 perp-fees
curl localhost:2112/metrics | grep perp_fees
```

No API keys required. All sources are public REST / RPC.

## Environment

| Var | Default | Notes |
|---|---|---|
| `PROM_LISTEN_ADDR` | `:2112` | listen address for the Prometheus scrape endpoint |
| `LOGS_TOKEN` | (unset) | optional, gates `/logs?tail=N` for remote log inspection |
| `RPC_ARBITRUM` | `https://arb1.arbitrum.io/rpc` | JSON-RPC for the GMX v2 Reader and the Gains reads |
| `RPC_BSC` | `https://bsc-dataseed.binance.org` | JSON-RPC for the Ours Reader |

See [`.env.example`](./.env.example) for the template.

## Notes

The harness has no off-chain config beyond venue endpoints. Each venue's quote logic lives in `cmd/script/<venue>.go` (`dydx.go`, `gmx.go`, `hyperliquid.go`, `lighter.go`, `gains.go`, `ours.go`). Adding a venue is one file + a registration in `main.go`.

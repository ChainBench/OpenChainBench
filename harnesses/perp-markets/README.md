# perp-markets

One row per perpetual market per venue (funding, open interest, 24h volume, top of book, mark), refreshed every minute and published as one JSON snapshot. The perp screens on the site (funding arbitrage, markets explorer, open-interest skew) are computed from this file.

## Run it

```bash
go run ./cmd/perp-markets
curl localhost:2112/v1/snapshot | jq '.markets | length'
```

Or `docker build -t perp-markets . && docker run -p 2112:2112 -v $PWD/out:/data/public perp-markets`.

## Venues

| venue | kind | endpoints | not available in bulk |
|---|---|---|---|
| hyperliquid | dex | `POST /info` `metaAndAssetCtxs` | top of book |
| binance | cex | `exchangeInfo`, `premiumIndex`, `fundingInfo`, `ticker/24hr`, `ticker/bookTicker` | open interest |
| bybit | cex | `instruments-info` (paged), `tickers` | — |
| lighter | dex | `orderBookDetails`, `funding-rates` | top of book |
| dydx | dex | indexer `perpetualMarkets` | top of book |
| paradex | dex | `markets`, `markets/summary` (both `asset_kind=PERP`) | — |
| aster | dex | `exchangeInfo`, `premiumIndex`, `fundingInfo`, `ticker/24hr`, `ticker/bookTicker` | open interest |
| extended | dex | `info/markets` | — |
| orderly | dex | `public/futures`, `public/info` | top of book |
| backpack | dex | `markets`, `markPrices`, `tickers`, `openInterest` | top of book |
| okx | cex | `instruments`, `tickers`, `mark-price`, `open-interest`, `funding-rate?instId=ANY` | — |
| bitget | cex | `contracts`, `tickers`, `current-fund-rate` | — |
| gate | cex | `contracts`, `tickers` | — |
| kucoin | cex | `contracts/active`, `allTickers` | — |
| mexc | cex | `contract/detail`, `contract/ticker`, `contract/funding_rate` | — |
| gains | dex | Arbitrum `trading-variables`, pricing `charts` | 24h volume, top of book |
| gmx | dex | Arbitrum `/v1/markets`, `/v1/markets/tickers`, `/v1/pairs` | top of book |
| ostium | dex | subgraph `pairs` (POST, Ostium's builder endpoint), `PricePublish/latest-prices` | 24h volume |
| jupiter | dex | `jlp-info`, then `market-stats` and `pool-info` for each of its 3 markets | top of book |

Only USDT-margined perpetuals in trading status are listed. Dated futures, USDC perpetuals, Binance's stock perpetuals (`TRADIFI_PERPETUAL`) and Bybit's stock, ETF, forex and commodity perpetuals (a `symbolType` other than empty or `innovation`) are left out; an instrument without `symbolType` fails the Bybit read as `decode` rather than pass as crypto. Hyperliquid's delisted assets are left out.

On the order-book DEXes:

- Lighter: inactive and reduce-only markets are left out, and so are prelaunch and pre-IPO markets (`funding_premium_multiplier` 1, i.e. 1/100). Spot books are not read.
- dYdX: only `ACTIVE` markets; the `FINAL_SETTLEMENT` ones are delisted.
- Paradex: USDC-settled perpetuals only; options and spot are not read.
- Aster: USDT perpetuals in `TRADING` status, without the `pre-launch` ones. The USD1, USDC and U-margined markets are left out.

Only crypto perpetuals are published. Venues that flag their non-crypto markets filter them themselves (see each venue below). Hyperliquid, Binance, Bybit, OKX, Bitget, Gate, KuCoin, Extended and Backpack are the reference: every symbol they list is crypto. The other venues (Lighter, dYdX, Paradex, Aster, Orderly, MEXC and the pool venues) keep a row only when a reference venue lists its symbol in its current rows (read within `DROP_AFTER`) and the row's mark is within 20% of the median mark of those reference rows. So Lighter's `TSLA` or `XAU` leave the snapshot, and so does a stock sharing a token's ticker, such as Lighter's `BB` (BlackBerry, about $10) next to the BounceBit token (under a cent). Until a reference venue has answered, those venues publish no rows. `perp_markets_venue_filtered_markets{venue}` counts the rows each of them leaves out, and is set only once the snapshot is written.

Extended, Orderly and Backpack settle in USD or USDC, so their USDC perpetuals are listed. Left out:

- Extended: markets not `ACTIVE` (prelisted, reduce-only, delisted), spot markets and the `RWA` category (stocks, indices, commodities, FX).
- Orderly: markets listed by a broker (`broker_id` set, symbols like `PERP_ADA_USDC_mythos`), which trade only through that broker's front end, and pre-TGE markets.
- Backpack: spot markets, order books not `Open` (closed, post-only) and stock or index perpetuals (`rwaMarketType` set).
- edgeX is not read: it has no bulk ticker over REST, and its ~150 live contracts would cost one request each per minute.

The five other CEXs also list stocks, indices, metals and commodities. Only crypto perpetuals are kept, by each venue's own flag: OKX `instCategory` 1, Bitget `isRwa` NO, Gate an empty `contract_type`, KuCoin `assetClass` CRYPTO, MEXC `type` 1 without the `STOCK_USDT` suffix. Pre-market contracts are left out (OKX `ruleType` pre_market, Gate `is_pre_market`, KuCoin `marketStage` PRE_MARKET, MEXC `preMarket`), and so are inverse contracts, Gate contracts in delisting, Bitget contracts whose status is not `normal`, and MEXC tickers absent from `contract/detail`.

On the pool venues (USDC-settled, the pool is the counterparty), only pairs quoted in USD are listed, so `USD/JPY` or `DAX/EUR` are left out. Also left out: Gains pairs delisted through a max leverage below 1x, Gains and Ostium pairs outside the venue's own crypto groups (Gains `crypto`, `altcoins`, `crypto-degen`; Ostium `crypto`, so Ostium's `SPX` index is not taken for the SPX6900 token), Gains and Ostium pairs without a price in the venue's feed, GMX swap-only and unlisted pools, and Jupiter's Beta markets (an order book run by GUM, not the JLP pool). Only the Arbitrum deployments of Gains and GMX are read.

## What a row means

- `symbol` is the canonical base shared across venues. `1000PEPE`, `kPEPE` and `SHIB1000` resolve to `PEPE` and `SHIB` with `unitsPerContract` 1000.
- A coin listed under another ticker resolves to the name most venues use: `RNDR` to `RENDER`, `LUNA2` to `LUNA`, `NEIROCTO` to `NEIRO`, `FILECOIN` to `FIL`. The table is `aliases` in `internal/symbol/canonical.go`; a pair enters it only when no venue lists both names and their prices match.
- `markUsd` and `book` are the price of one canonical token, i.e. the venue price divided by `unitsPerContract`.
- `openInterestUsd` counts one side. Bybit's `openInterestValue` counts both sides, so the harness reads `singleOpenInterestValue`. Lighter's `open_interest`, dYdX's `openInterest` and Orderly's base-unit open interest times the mark count one side; Extended's `openInterest` is already in USD. Hyperliquid's `openInterest`, Lighter's `open_interest_usd`, Paradex's `open_interest` and Backpack's `openInterest` count both sides (in lots they are always even, twice one side), so the harness halves Hyperliquid, Paradex and Backpack and ignores Lighter's USD figure. Gate's ticker `total_size` counts both sides too (it is always even, twice `position_size`), so the harness reads `position_size`, the long side, times `quanto_multiplier` and the mark. OKX `oiUsd`, Bitget `holdingAmount`, KuCoin `openInterest` and MEXC `holdVol` are one side: their counts in lots are often odd, which a long-plus-short total never is.
- dYdX publishes no mark price: its oracle price, which it margins on, is the mark.
- `volume24hUsd` counts each trade once. KuCoin's `turnoverOf24h` counts maker and taker, twice its own candles, so the harness halves it. OKX publishes base units only (`volCcy24h`), multiplied by the last price.
- `funding.rate` is the venue's rate per its own interval (`intervalHours`: 1 on Hyperliquid, Lighter, dYdX, Extended and Backpack; 4 or 8 on Binance, Bybit and Orderly, where `funding_period` gives it per market; `funding_interval_minutes` on Paradex (8 today); 1, 2, 4 or 8 on Aster and on the other CEXs, read per contract). Lighter's `funding-rates` feed quotes an 8-hour rate for an hourly payment, so the harness divides it by 8. A row whose venue gives no interval has no funding rather than an assumed 8h, Binance aside, where `fundingInfo` lists only the contracts that differ from 8h. Normalisation to a common period is the consumer's job.
- On a pool venue (gains, gmx, ostium, jupiter) `openInterestUsd` is absent and `openInterestSplit` carries the long and short position sizes in USD. On an order book every contract has a long and a short holder, so one side is the whole of it: the gross size of all positions is twice `openInterestUsd`. A pool takes the other side of the net, so long and short differ, no single side stands for the market, and `longUsd + shortUsd` is the gross size, which matches twice an order book's `openInterestUsd`, not `openInterestUsd` itself. GMX, Jupiter and Ostium value each side's tokens at the mark. Gains values each side at its size when opened (collateral × leverage), with every collateral converted at today's price, which is how Gains reports it.
- A GMX market is one pool (`BTC/USD [BTC-USDC]`), and a Gains degen pair (`BTCDEGEN/USD`) is its own market, so a pool venue can list several rows per symbol. GMX prices `kPEPE` per PEPE, so its `unitsPerContract` is 1.
- `carry` is the cost of holding each side for `intervalHours`, funding and borrow together, as a fraction of the position: positive means the holder pays, negative means the holder is paid. It is set on the pool venues, where the two sides do not pay the same rate. `funding` stays absent there: GMX's funding is paid by the heavier side and spread over the lighter side's size, and Gains multiplies the receiving side's rate by the long/short ratio.
  - gmx: `netRateLong` and `netRateShort` from `/markets/tickers`, which GMX quotes per hour with a positive sign for income, so the sign is flipped.
  - gains: the USDC vault's v10 funding rate, moved forward to `lastRefreshed` by its skew velocity as the Gains SDK does, the receiving side's multiplier, plus the v2 borrow rate on both sides, per second times 3600; a read without the USDC vault fails with `decode`. Pairs still on the v1 borrowing model (a `feePerBlock` on the pair or its group) have no `carry`.
  - ostium: the rollover per block (`brokerPremium ± lastRolloverLongPure`, floored at zero unless negative rollover is allowed) times 12,000 blocks an hour, the rate Ostium's contracts and Python SDK assume (10/3 blocks a second). Ostium's funding is off on every pair (`maxFundingFeePerBlock` 0); a pair with funding on fails the read with `decode`, since the carry would leave it out.
  - jupiter: `longBorrowRatePercent` and `shortBorrowRatePercent` per hour. Jupiter has no funding on its pool markets.
- A field missing from a row means the venue does not publish it. It never means zero.

## Failure behaviour

Each venue is read on its own schedule, with a per-read timeout. When a read fails:

- the venue keeps its last rows and carries the error code in `venues[].lastError` (`rate_limited`, `timeout`, `upstream_status`, `decode`, `unreachable`);
- past `STALE_AFTER` it is flagged `stale: true`;
- past `DROP_AFTER` its rows leave the snapshot, while the venue stays listed.

An unparsable number fails the whole venue read, so a format change upstream shows up as `decode` instead of as a wrong figure. So does a row the snapshot cannot encode, such as an open interest that overflows or a funding time past year 9999: that venue fails, the others are still published.

## Endpoints and metrics

- `GET /v1/snapshot`: the latest snapshot once it is written atomically to `SNAPSHOT_FILE` for a static file server. A failed write leaves both on the previous snapshot.
- `GET /metrics`, updated only after a snapshot is written:
  - `perp_markets_last_publish_unix`
  - `perp_markets_venue_markets{venue}`
  - `perp_markets_venue_last_success_unix{venue}`
  - `perp_markets_venue_stale{venue}`
  - `perp_markets_venue_filtered_markets{venue}`
  - `perp_markets_fetch_errors_total{venue,code}`

## Contract

The snapshot shape is defined once, in `src/lib/perp-markets/snapshot-schema.ts` (zod).

- `pnpm contract:perp-markets` writes `schema/snapshot.schema.json` from it.
- `go generate ./...` turns that file into `internal/snapshot/snapshot_gen.go`.
- CI fails when either generated file is stale.
- `testdata/snapshot.golden.json` is produced by the Go tests (`go test ./internal/app -update`) and parsed by the site's schema test.
- The site drops fields it does not know, so the harness can ship a new optional field before the site reads it.

## Configuration

Every variable is in `.env.example`. Durations use Go syntax (`90s`, `3m`). `UPSTREAM_<VENUE>` (for example `UPSTREAM_BINANCE`) points a venue at another base URL. Gains and Ostium read a second host, set by `UPSTREAM_GAINS_PRICING` and `UPSTREAM_OSTIUM_PRICES`; `UPSTREAM_OSTIUM` is the subgraph's full URL.

## Deployment

It runs on the OCB VPS as the `ocb-perp-markets` container, on the `ocb_web` network, with `/data/state/aggregate/perp-markets` mounted as `/data/public` (owned by uid 10001). Caddy serves that directory at `https://kv.openchainbench.com/aggregate/perp-markets/snapshot.json`. The `ocb-prom` job `perp-markets` scrapes `ocb-perp-markets:2112`. Redeploy with the shared `redeploy-harness.sh ocb-perp-markets perp-markets`.

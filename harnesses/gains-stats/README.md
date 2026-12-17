# gains-stats

Gains protocol activity per chain and UTC day, read from the diamond's logs on Arbitrum, Polygon,
Base, MegaETH and ApeChain, and published as one JSON history for the `/gains` page. No Dune, no
indexer: every figure comes from `eth_getLogs` on public RPCs. Design: ADR 0005.

## Run it

```bash
STATE_FILE=./out/state.json HISTORY_FILE=./out/history.json go run ./cmd/gains-stats
curl localhost:2112/v1/history | jq '.completeThrough'
```

The first run backfills from 2025-08-05, the first whole day after the first `FeesProcessed` event
(2025-08-04, partway through the day: that day's destination and holding fees also cover trades
before v10); later runs fold only the days closed since. A day is folded once its end is two hours old on the chain, then never again.

| Env | Default | Meaning |
|---|---|---|
| `STATE_FILE` | `/data/state/gains-stats.json` | cursors, folded rows, trader registry |
| `HISTORY_FILE` | `/data/public/history.json` | the file Caddy serves |
| `METRICS_ADDR` | `:2112` | `/metrics` and `/v1/history` |
| `SWEEP_EVERY` | `1h` | sweep interval |
| `GAINS_RPC_<CHAIN>` | public RPC | override per chain (`ARBITRUM`, `POLYGON`, `BASE`, `MEGAETH`, `APECHAIN`) |

## Figures

| Figure | Event | Rule |
|---|---|---|
| Volume | `FeesProcessed.positionSizeCollateral` | opens, closes, liquidations, resizes |
| Trading and liquidation fees | `FeesProcessed.totalFeesCollateral` | order type 6 is the liquidation fee |
| Fee destinations | `Gov`, `GToken`, `GTokenOc`, `GnsOtc`, `Referral`, `TriggerFeeCharged` | `GToken` and `GTokenOc` (its collateral buffer) are the vault; `GnsOtc` is the GNS buyback |
| Holding fees | `HoldingFeesChargedOnTrade.amountSentToVaultCollateral` | funding plus borrowing to the vault |
| Traders | `FeesProcessed.trader` | distinct per chain and day; 7 and 30 day windows across chains |
| Open interest | `PairOiAfterV10Updated` post-state plus `BorrowingPairOiBeforeV10Updated` | last event of the day per collateral and pair; quiet pairs carry over; the pre-v10 book is seeded once from the diamond (see below) |
| Collateral price | `collateralPriceUsd` of `MarketExecuted`, `LimitExecuted`, `PositionSizeIncreaseExecuted`, `PositionSizeDecreaseExecuted` | daily mean; DAI, USDC, USDm at 1.00; a quiet day keeps the last price |
| GNS mint and burn | GNS `Transfer` from or to the zero address | cause from the same transaction, below |
| GNS buyback | `OtcExecuted` | collateral spent in cents, GNS sent to treasury and staking |
| GNS supply | `totalSupply()` two hours behind the head | minus the mints and burns after the last folded day, then walked back day by day |

A GNS mint or burn takes its cause from the other logs of its transaction, first match wins:
a gToken vault `Refilled` (mint) or `Depleted` (burn) is **vault**; a mint to the diamond is
**rewards**; a burn from the diamond is **buyback**; any log of the chain's GNS bridge is **bridge**;
anything else is **other**. Supply is per chain: a bridge burns on one chain and mints on another.

Amounts are summed in collateral units and converted to cents once per collateral and day.

Positions opened before v10 move the `BeforeV10` book, which has no post-v10 event. On a chain's
first run the harness reads `getBorrowingPairOiBeforeV10` for every pair at the head, then walks
the `BorrowingPairOiBeforeV10Updated` logs from 2025-08-05: the first event of each pair gives its
opening value. That costs one `eth_call` per pair (about 500 on Arbitrum) and one log scan.

## Failure behaviour

A chain-day that fails (RPC error, null block or logs, unknown event layout, missing price) stops
that chain's sweep. So does a transaction that breaks the diamond's shape: a `FeesProcessed`
without exactly one execution event, fee shares that do not add up to the total, or an execution
without an open interest update. A renamed event then holds the day instead of reading as zero;
the published history stops at the last day every chain has folded. The state file is written
atomically and is a cache of the chain: deleting it costs one backfill.

## Metrics

`gains_stats_chain_frozen_through_unix{chain}`, `gains_stats_sweep_errors_total{chain}`,
`gains_stats_complete_through_unix`, `gains_stats_last_publish_unix`,
`gains_stats_gns_supply_drift_total{chain}` (counts `totalSupply()` reads that the folded mints and
burns do not explain; the gap is booked as an other mint or burn on the last folded day, so earlier
days keep their supply).

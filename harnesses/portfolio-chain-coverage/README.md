# portfolio-chain-coverage

OpenChainBench harness measuring **Portfolio API Chain Coverage** — for each wallet-portfolio API provider, how many blockchains does the vendor *claim* to support, and on how many does their API *actually return real balances*?

## What it measures

Two honest numbers per provider, once per day:

| Number | Meaning | How |
|---|---|---|
| **listed** | Chains the vendor self-declares via a machine-readable catalog endpoint | One catalog call per provider |
| **verified** | Chains where the vendor's portfolio API returned a real balance for the shared test-address set | 1 EVM sweep call + up to 129 probe calls per provider (CoinStats: one per entry it lists, ~105); Moralis instead makes one call per candidate chain |

The gap between listed and verified is the story: a chain in a marketing list is not the same as a chain where the balance indexer actually works.

## Providers tracked

| Provider | Auth | listed source | verified probe |
|---|---|---|---|
| CoinStats | `X-API-KEY` header | `GET /wallet/blockchains` (`connectionId` rows) | `GET /wallet/balances?networks=all` (all EVM in one call) + `GET /wallet/balance?connectionId=<chain>` for every entry of the shared probe set that CoinStats lists in its own catalog (~105 of the 140 in `addresses.go`) |
| Zerion | Basic auth (key as username, empty password) | `GET /v1/chains/` (`data[].id`) | `GET /v1/wallets/<addr>/portfolio?currency=usd` for the shared EVM address + every funded 20-byte 0x probe wallet → merged `positions_distribution_by_chain` (EVM only, 5s spacing, sweep aborts on a second 429) |
| Zapper | `x-zapper-api-key` header | none exists → probe-visible networks, exported with `listed_source="probe"` | `POST /graphql` `portfolioV2 → tokenBalances → byNetwork` (single call covers both numbers) |
| Mobula | `Authorization` header | `GET /api/1/blockchains` | `GET /api/1/wallet/portfolio?wallet=<addr>&blockchains=<names>` for the EVM address (every mainnet in its catalog) + every deduped address in the shared probe set (that address's own chains), best-effort (4xx tolerated); falls back to `fetchAllChains=true` when the catalog gives no name to target |
| Moralis | `X-API-Key` header | none exists → chains its net-worth call accepted, exported with `listed_source="probe"` | `GET /api/v2.2/wallets/<EVM>/net-worth?chains[]=…` (candidate list, see `MORALIS_CHAINS`) + Solana gateway `GET /account/mainnet/<SOL>/portfolio` best-effort (4xx tolerated) |
| BTB Finance | none (public tier, 20 calls a minute) | none exists → chains its answers name in `chainsRead`, plus Solana and Sui, exported with `listed_source="probe"` | `GET /api/v1/wallets/<addr>/tokens` for the shared EVM address + every funded 20-byte 0x probe wallet + the shared Solana and Sui addresses; `tokens[].usd` summed per chain (3.5s spacing, sweep publishes nothing on a 429) |

A provider whose key env var is empty is **skipped gracefully** (logged once) — the harness runs with a partial cohort rather than failing.

## Fairness rules

- **Identical test addresses for every provider.** One shared EVM address (`0xF977814e90dA44bFA03b6295A0616a897441aceC`, Binance 8 hot wallet — covers every EVM chain where it holds a balance in one sweep) plus a pinned set of 140 entries, one per chain: 67 non-EVM chains and 73 long-tail EVM chains, on 128 distinct public high-balance addresses (exchange cold wallets, protocol treasuries, Cosmos community-pool module accounts — full list with sourcing rules in `cmd/script/addresses.go`). Every provider that accepts an address type gets the identical address.
- **Verified threshold: balance value > $1** per chain — filters dust/spam-token noise while staying far below the real balances these wallets hold. When a response carries no USD pricing at all, native token amount > 0 counts instead.
- **listed vs verified are never mixed.** `listed` is what the vendor declares; `verified` is what the probe observed. Zapper, Moralis and BTB Finance have no standalone catalog endpoint, so their listed counts come from the probe and are labeled `listed_source="probe"` (vs `"declared"` for the others) so dashboards can qualify the comparison.
- **Same timeout and retry policy for everyone except Zerion.** Per-call timeout 20s (45s for Zerion, which computes on demand); one retry after 30s on 5xx/timeout. A 4xx is not retried, except that Zerion gets one retry per cycle, 60s after a 429.
- **Publish-then-leave.** The provider's previous verified count stays published (Prometheus retention carries it forward) in four cases: all its balance calls fail; a rate limit stops a CoinStats, Zerion or BTB Finance sweep; exhausted credits or refused access stop a CoinStats or BTB Finance sweep; BTB Finance's call for the shared EVM address fails. After any other failure, the cycle publishes the chains that answered, so the count can dip until the next cycle, or for CoinStats chains probed one by one until their next sweep, about 9 days later. Timeouts, rate limits and auth errors that remain after any retry are counted in `portfolio_probe_errors_total`; other providers are unaffected.

## Probe budget

Probes spend paid API credits, so the cadence is deliberately daily:

- CoinStats: ~107 calls (1 catalog + 1 EVM sweep + ~105 per-chain probes) when the per-chain probes run, every 9 days (`COINSTATS_SWEEP_INTERVAL_HOURS`, default 216); 2 calls in the other cycles
- Zerion: ~55 calls (1 catalog + ~54 wallet sweeps, 5s spacing)
- Zapper: 1 call
- Mobula: ~131 calls (1 catalog + 1 EVM sweep + 129 probe wallets best-effort)
- Moralis: ~19-37 calls (1 net-worth per candidate chain + native-balance fallbacks + 1 Solana best-effort)
- BTB Finance: ~66 calls (one per wallet, 3.5s spacing, no key and no credits)

Total ≈ 365-405 upstream calls/day for the full cohort (~11k/month, far below every vendor's monthly quota). Rate limits bite on bursts, not volume: every multi-chain sweep spaces calls by 1.5s (`sweepSpacing`), so a cycle takes a few minutes and no vendor ever sees more than ~40 requests/minute. `portfolio_probe_calls_total{provider}` counts every attempt (retries included) — watch `increase(...[30d])` against each vendor's quota to catch drift. One full cycle runs at startup, then every `PROBE_INTERVAL_HOURS` (default 24 — **never lower the default**). Providers run sequentially with 5s spacing.

## Metrics

| Name | Type | Labels | Help |
|---|---|---|---|
| `portfolio_chains_listed` | gauge | provider, listed_source | Self-declared chain count. `listed_source` is `declared` (catalog endpoint) or `probe` (Zapper, Moralis, BTB Finance: probe-visible networks). |
| `portfolio_chains_verified` | gauge | provider | Distinct chains with a real balance (> $1, or native amount > 0 when USD absent) for the canonical test addresses. |
| `portfolio_probe_latency_ms` | gauge | provider | Aggregate HTTP round-trip across all calls of the last probe cycle. |
| `portfolio_probe_errors_total` | counter | provider, kind | Probe failures bucketed as timeout / auth / rate_limit / server_error / not_found / parse / other. |
| `portfolio_last_probe_timestamp` | gauge | provider | Unix time of the last cycle that published at least one value. Staleness alarm for the daily cadence. |
| `portfolio_probe_calls_total` | counter | provider | Upstream HTTP attempts per provider (retries included). Monthly credit-budget watchdog. |
| `portfolio_chains_probed` | gauge | provider | Chains tested with a known-funded address and answered definitively. `verified/probed` = demonstrable indexer success rate. |

## Env vars

| Var | Required | Default | Purpose |
|---|---|---|---|
| `COINSTATS_API_KEY` | no* | — | CoinStats key. Empty = provider skipped. |
| `ZERION_API_KEY` | no* | — | Zerion key. Empty = provider skipped. |
| `ZAPPER_API_KEY` | no* | — | Zapper key. Empty = provider skipped. |
| `MOBULA_API_KEY` | no* | — | Mobula key. Empty = provider skipped. |
| `MORALIS_API_KEY` | no* | — | Moralis key. Empty = provider skipped. |
| `PROBE_INTERVAL_HOURS` | no | `24` | Hours between probe cycles. Do not lower without a credit-budget reason. |
| `COINSTATS_BASE_URL` / `BTB_BASE_URL` / `ZERION_BASE_URL` / `ZAPPER_BASE_URL` / `MOBULA_BASE_URL` / `MORALIS_BASE_URL` / `MORALIS_SOL_BASE_URL` | no | vendor prod hosts | Override an API host without a rebuild. |
| `MORALIS_CHAINS` | no | EVM mainnets per docs.moralis.com/supported-chains | Comma-separated hex chain ids for the Moralis net-worth candidate list. |
| `LOGS_TOKEN` | no | — | Enables `GET /logs?tail=N` (header `X-Logs-Token`). Unset = endpoint disabled. |

\* at least one key should be set for the harness to publish anything.

## Endpoints

| Path | Purpose |
|---|---|
| `GET /metrics` | Prometheus exposition. Scraped by the OCB Prometheus. |
| `GET /health` | Plain `ok`. Deploy probe. |
| `GET /logs?tail=N` | Ring-buffered stdout, gated by `LOGS_TOKEN`. |
| `GET /` | Banner string. |

## Development

```bash
go vet ./...
go build -o /tmp/pcc ./cmd/script
go test ./...
```

The response parsers are unit-tested against JSON fixtures in `cmd/script/parse_test.go` — vendor payload shape drift shows up as a `kind="parse"` error bucket in production and as a red test locally.

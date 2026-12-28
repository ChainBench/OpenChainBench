# privacy-rails

Read-only probes of every automatable route to buy or sell Monero (XMR) and
Zcash (ZEC), for OpenChainBench bench 320 (`monero-routes`) and bench 321
(`zcash-shielded-routes`). The study behind the route list, with every route
that was dropped and why, is `docs/methodology/privacy-routes.md`.

Read-only by construction: quotes, order books, offer lists, status and
address-validation endpoints. It holds no key that can move funds, signs
nothing and never calls an endpoint that creates an order or a deposit
address. NEAR 1Click is quoted with `dry:true` only.

## Routes

| Cohort | Route | File | What is read |
|---|---|---|---|
| no account | eigenwallet | `route_eigenwallet.go` | maker directory, BTC→XMR |
| no account | BasicSwap | `route_basicswap.go` | public offer book |
| no account | RetoSwap | `route_retoswap.go` | Haveno book via haveno.markets |
| no account | BitcoinVN | `route_bitcoinvn.go` | non-binding quote, address validation |
| no account | ChangeNOW | `route_changenow.go` | legacy v1 estimate, min amount, address validation |
| no account | Exolix | `route_exolix.go` | floating rate |
| no account | Wagyu | `route_wagyu.go` | swap quote (not an order) |
| no account | THORChain | `route_thorchain.go` | quote, pool, Monero opening steps |
| no account | Maya | `route_maya.go` | quote (refusals come as HTTP 200) |
| no account | NEAR Intents | `route_oneclick.go` | 1Click dry quote |
| account | Kraken, Bitfinex, WhiteBIT, HitBTC, Binance, Bitget, Gemini | `route_<venue>.go`, `book.go` | public order book, fees from the venue's pages |
| bridge | HXMR, XMR2, XMRN, UZEC on Hyperliquid | `wrapped.go` | wrapped mid against the native reference |

Every route implements `Route` (`route.go`); order books add `BookRoute`,
Zcash address probes add `ZecAddressProber`. A route has its own timeout
(25 s per call), its own spacing between calls (`Budget`), and runs in its
own goroutine: one route failing or hanging never delays or empties another.

## Metrics

Labels are bounded: route slugs come from the compiled list, `asset` from
{XMR, ZEC}, `kind` from {buy, sell}, `bucket` (the trade size in USD) from the configured ladder
(at most 6 rungs), outcomes and reasons from closed vocabularies
(`reasons.go`). Nothing a route returns becomes a label verbatim.

| Metric | Meaning |
|---|---|
| `privacy_route_cost_bps` | value lost between what leaves and what arrives, bps of what leaves, both at the same snapshot's reference mid; all-in; can be negative; only set on an ok probe |
| `privacy_route_added_fee_bps{component}` | the part of the cost the harness added because the quote left it out (trading, withdrawal) |
| `privacy_route_fees_complete` | 0 when a fee could not be sourced: published, not comparable |
| `privacy_route_destination_ok` | 1 when the cell delivers to the bench's destination class (for a ZEC buy: the Orchard-only address); absent when unknown |
| `privacy_route_announced_seconds` | the route's own estimate; absent when it announces none, never 0 |
| `privacy_route_quote_seconds` | histogram of answered quote requests (ok or refused) on API routes, send to parsed answer; listings, rate feeds and order books are not timed (benches 333, 334) |
| `privacy_route_indicative` | 1 when the cost is a displayed rate, not a quote for this size |
| `privacy_route_probe_total{outcome}` | ok, refused, outage, not_listed, rate_limited, ref_stale. Availability = ok / (ok + refused + outage) |
| `privacy_route_reason_total{outcome,reason}` | why a probe was not ok |
| `privacy_route_last_outcome{outcome}` | the latest probe's outcome |
| `privacy_route_max_size_under_1pct_usd{method}` | `book`: exact, by bisection on the book; `ladder`: largest probed rung under 100 bps, a lower bound |
| `privacy_book_depth_1pct_usd{side}` | order book depth within 1 % of the book's mid |
| `privacy_zec_address_accepted{kind}` | per destination kind: transparent, orchard_only_ua, ua_with_transparent, sapling_only |
| `privacy_zec_shielded_verdict` | Orchard-only accepted (1) or refused (0), only when the transparent control passed in the same pass |
| `privacy_thorchain_xmr_step{step}` | vault_vote_passed, churn_resumed, vault_created, halts_lifted, inbound_address_published, pool_available |
| `privacy_wrapped_gap_bps` | wrapped token mid against the native reference, never ranked |
| `privacy_ref_price_usd`, `privacy_ref_age_seconds`, `privacy_ref_sources`, `privacy_ref_source_up` | the reference and its freshness |
| `privacy_address_check_ok{kind}` | startup check of each configured destination |

Every series carries `region`.

## The guard this harness is built around

The previous version voided its shielded-payout verdict three times with an
address that was remembered rather than read: its checksum failed, the route
refused both the shielded and the transparent probe, and two identical
refusals were published as a finding. It then made the opposite mistake: a
unified address with a transparent receiver inside it was "accepted", which
proves nothing about shielded delivery.

So `addr/` decodes every Zcash destination down to its receivers (ZIP-316:
bech32m, F4Jumble inverted, padding, typecode items), tested against the 60
official vectors in `addr/testdata/`. The Orchard-only destination must
decode to exactly one Orchard receiver, or no Zcash delivery probe runs. The
transparent control is probed first, and a shielded refusal is only published
when the control was accepted in the same pass. Monero (Keccak checksum,
network byte) and Bitcoin (bech32/bech32m, base58check) destinations are
checked the same way.

## Running it

```
cp .env.example .env   # fill in the destinations
set -a; . ./.env; set +a
go run ./cmd/monitor
```

One local pass that writes its metrics to a file:

```
MAX_CYCLES=1 DUMP_METRICS=/tmp/privacy.prom go run ./cmd/monitor
```

`METRICS_ADDR` defaults to `:2112`, `TICK_SECONDS` to 600. Gates:
`gofmt -l .`, `go vet ./...`, `go build ./...`, `go test ./...`.

## Tests

`cmd/monitor/testdata/` holds responses recorded byte for byte from the real
endpoints on 2026-12-24, each with its request, time and HTTP status in the
`.req.txt` next to it. None is written by hand. They cover a quote, a
refusal with its reason, a 200 refusal (Maya, Exolix below minimum), an
outage (a Cloudflare 403), an unexpected body (HTML where JSON was due), a
pool that does not exist (THORChain XMR), an empty book (Xeggex), a pair not
listed (Gemini XMR, Exolix ZEC) and the 1Click dry quote carrying no deposit
address. One cost per bench is recomputed by hand in the test comments.

## NEAR Intents

The 1Click terms of service (updated 2026-12-09) restrict benchmarking in
section 4.1(b). The maintainer confirmed on 2026-12-24 that OpenChainBench is
authorized, so the route is on by default; `ENABLE_ONECLICK=0` turns it off.
Every quote is a dry run.

# Harness · pumpfun-launch-ws

> Real-time monitor that races every pump.fun launch WebSocket feed against
> the chain itself and produces the metrics consumed by
> [`benchmarks/pumpfun-launch-ws.yml`](../../benchmarks/pumpfun-launch-ws.yml).

**Bench**: [№ 319 · pump.fun launch WebSocket feeds](../../benchmarks/pumpfun-launch-ws.yml)

## How it works

Three moving parts, one process:

1. **Ground truth, from the chain.** The harness follows Solana mainnet's
   pump.fun `CreateEvent` transactions over a Yellowstone gRPC
   (gRPC-geyser) stream when `GRPC_URL` is set; without a gRPC endpoint it
   falls back to mainnet logs over WebSocket (`logsSubscribe`), polling the
   slot and backfilling missed slots with `getBlock`. Either way it decodes
   pump.fun's `CreateEvent` instruction by its 8-byte discriminator and
   confirms each launch by decoding the transaction from the block. A launch
   only enters the race book once its transaction is confirmed. No feed gets
   a say in what counts.
2. **Feeds, on one clock.** Every feed (pumpdata.fun at shred, confirmed and
   processed commitment, PumpPortal's `subscribeNewToken`, PumpAPI's keyless
   firehose, Bitquery's graphql-ws stream, Solana Tracker's latest-tokens
   room) runs the same connection code path. Each report is stamped on
   the harness wall clock at arrival. Provider timestamps never enter the
   numbers.
3. **The race.** For every confirmed launch, the first feed within each
   commitment class wins that class's first-report share. The other feeds
   in the class are scored by how many milliseconds behind that first
   report they arrived. Launches a feed misses (nothing reported within 30 s of
   the score start) count against its coverage; reports that arrive while a
   feed was down are excluded from latency but never from coverage. Downtime
   is measured, not forgiven.

The harness keeps a rolling 24-hour book and re-publishes every metric every
30 seconds.

**Unranked baseline.** When `LASERSTREAM_URL` is set, the harness also runs a
second Yellowstone gRPC subscription against Helius LaserStream at processed
commitment. LaserStream is wire-compatible with the open Yellowstone gRPC
protocol (www.helius.dev/docs/laserstream), the protocol the ground truth
rides, so the row is a raw baseline, not a race row: measured and published,
never ranked. Mainnet access needs a Helius Business plan
(www.helius.dev/pricing).

## Where the data goes

Prometheus text at `http://localhost:2117/metrics` (configurable via
`LISTEN_ADDR`). `/health` answers `ok`; `/logs` serves the in-memory log ring
buffer, protected by `LOGS_TOKEN` when set.

## Metrics produced

All series carry `{region, chain="solana"}`. Feed series also carry
`{provider, commitment}`; feed-lifecycle series carry `{feed}`.

| Metric | Type | Meaning |
| --- | --- | --- |
| `pumpfun_launch_ws_lag_vs_first_milliseconds` | histogram | Ms behind the first report in the same commitment class. Fastest feed in the class reads 0. |
| `pumpfun_launch_ws_lag_vs_chain_milliseconds` | histogram | Signed ms versus the chain's confirmed receipt. Negative means the feed reported before confirmation. |
| `pumpfun_launch_ws_coverage_pct` | gauge | Share of chain-confirmed launches in 24 h this feed reported at all. |
| `pumpfun_launch_ws_first_share_pct` | gauge | Share of launches this feed reported that it was also first to report within its commitment class. |
| `pumpfun_launch_ws_missed_total` | counter | Launches not reported by the miss deadline. |
| `pumpfun_launch_ws_missed_while_disconnected_total` | counter | Subset of misses where the feed was down at the score start. |
| `pumpfun_launch_ws_excluded_disconnect_total` | counter | Launches excluded from latency because the feed was down or the report was a replay. |
| `pumpfun_launch_ws_recovered_total` | counter | Replay reports: launches delivered only after a reconnect replay, never counted as coverage. |
| `pumpfun_launch_ws_unconfirmed_reports_total` | counter | Feed-reported mints the chain never confirmed within 5 minutes. |
| `pumpfun_launch_ws_unverifiable_reports_total` | counter | Reports for mints the ground truth never confirmed and could not rule out (unreadable slots). |
| `pumpfun_launch_ws_gt_late_total` | counter | Late ground-truth confirmations correcting earlier misses; corrected count is missed minus gt_late. |
| `pumpfun_launch_ws_reverted_total` | counter | pumpdata.fun revert frames seen on the shred stream. |
| `pumpfun_launch_ws_launches_total` | counter | Confirmed launches seen since start; the coverage denominator. |
| `pumpfun_launch_ws_slots_unreadable_total` | counter | Slots the backfill could not read; a ground-truth gap counter. |
| `pumpfun_launch_ws_feed_reconnects_total` | counter | WebSocket reconnections per feed. |
| `pumpfun_launch_ws_feed_disconnected_seconds_total` | counter | Downtime per feed. |
| `pumpfun_launch_ws_feed_health` | gauge | 1 connected, 0 disconnected or dialing, per feed. |
| `pumpfun_launch_ws_shred_down_seconds_total` | counter | Seconds the provider's upstream shred feed was not live, as observed from its own liveness announcements while connected. |
| `pumpfun_launch_ws_decode_errors_total` | counter | Frames a feed delivered that the adapter could not decode; a rising rate means the protocol moved. |
| `pumpfun_launch_ws_commitment_at_receipt_total` | counter | Chain confirmation status read back for sampled launch reports: deterministic one-in-ten per feed, signature-carrying reports only, each reading the RPC node's view one round trip after receipt. |
| `pumpfun_launch_ws_commitment_sample_dropped_total` | counter | Reports not sampled for commitment_at_receipt, by reason: no_signature, replayed, rate_limited. |

## Run locally

```bash
cd harnesses/pumpfun-launch-ws
cp .env.example .env        # fill in what you have
go run ./cmd/script/
```

The public mainnet-beta RPC works for a smoke test but rate-limits hard;
point `RPC_WS_URL` and `RPC_URL` at a paid Solana RPC for real numbers.
Without keys the harness still runs: the confirmed stream runs keyless in
15-minute sessions, but the free tier allows one socket per caller IP, so a
keyless deploy runs exactly one pumpdata row (the confirmed one) plus
PumpPortal and PumpAPI, and prints which rows it dropped and why. Set `PUMPDATA_KEY_CONFIRMED`,
`PUMPDATA_KEY_PROCESSED` and `PUMPDATA_KEY_SHRED` to run all three pumpdata rows.
Set `BITQUERY_TOKEN` (paid, bitquery.io/pricing) to run the Bitquery row.
Set `SOLANATRACKER_KEY` (paid, solanatracker.io/data-api) to run the
Solana Tracker row. Set `LASERSTREAM_URL` (Helius LaserStream endpoint,
Business plan) to run the unranked gRPC baseline.

## Run on Railway

Root directory: `harnesses/pumpfun-launch-ws/`. The `Dockerfile` builds the
single binary; `railway.toml` health-checks `/health`. Set the same variables
as `.env` in the service. Railway auto-sets `RAILWAY_REPLICA_REGION`, which
the harness reads as `region` when `REGION` is not set explicitly.

## Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `RPC_WS_URL` | no | `wss://api.mainnet-beta.solana.com` | Solana RPC WebSocket for `logsSubscribe`. |
| `RPC_URL` | no | `https://api.mainnet-beta.solana.com` | Solana RPC HTTP for `getSlot` and `getBlock`. |
| `GRPC_URL` | no | (unset) | Yellowstone gRPC (gRPC-geyser) endpoint. When set, ground truth runs the geyser stream instead of the logs fallback. |
| `GRPC_TOKEN` | no | (unset) | `x-token` header for the gRPC endpoint. |
| `PUMPDATA_KEY_CONFIRMED` | no | (keyless) | pumpdata.fun API key for the confirmed stream. |
| `PUMPDATA_KEY_PROCESSED` | no | (keyless) | pumpdata.fun API key for the processed stream. |
| `PUMPDATA_KEY_SHRED` | no | (unset) | Key for the shred stream. Required: keyless shred runs 15-minute previews with an hour cooldown. |
| `PUMPPORTAL_KEY` | no | (keyless) | PumpPortal key, optional. The subscribeNewToken stream runs keyless by default; when set, the key rides the dial URL as `?api-key=`. |
| `BITQUERY_TOKEN` | no | (unset) | Bitquery streaming token, paid (bitquery.io/pricing). Without it the Bitquery row drops. |
| `SOLANATRACKER_KEY` | no | (unset) | Solana Tracker Datastream key, paid (solanatracker.io/data-api). Without it the Solana Tracker row drops. |
| `LASERSTREAM_URL` | no | (unset) | Helius LaserStream gRPC endpoint (wire-compatible with the open Yellowstone gRPC protocol, www.helius.dev/docs/laserstream). Without it the unranked baseline row drops. |
| `LASERSTREAM_KEY` | no | (unset) | `x-token` for the LaserStream endpoint, when the provider expects one. |
| `LOGS_TOKEN` | no | (unset) | Protects `GET /logs`; unset disables the endpoint. |
| `LISTEN_ADDR` | no | `:2117` | Listen address for `/metrics`, `/health`, `/logs`. |
| `REGION` | no | `RAILWAY_REPLICA_REGION`, else `us-east` | `region` label on every series. |

## Project layout

```
cmd/script/
  main.go          entrypoint, wiring, 30 s publish loop
  config.go        env parsing
  groundtruth.go   logsSubscribe + getSlot + getBlock, CreateEvent decode
  yellowstone.go   Yellowstone gRPC (geyser) ground truth stream
  decode.go        CreateEvent instruction decode + base58
  feeds.go         shared WebSocket feed lifecycle (ping, reconnect, health)
  pumpdata.go      pumpdata.fun adapter (confirmed, processed, shred; keyed + keyless)
  pumpportal.go    PumpPortal adapter (subscribeNewToken, keyless)
  pumpapi.go       PumpAPI adapter (firehose filter, keyless)
  bitquery.go      Bitquery adapter (graphql-ws / graphql-transport-ws)
  solanatracker.go Solana Tracker adapter (latest-tokens room, pumpfun filter)
  laserstream.go   Helius LaserStream unranked gRPC baseline (processed commitment)
  race.go          the race book: scoring, misses, exclusions, 24 h retention
  metrics.go       Prometheus metrics + HTTP server
  loghub.go        in-memory log ring buffer behind /logs
```

## Testing

```bash
CGO_ENABLED=0 go test ./...
```

Tests run fully offline against fixtures and loopback HTTP servers. No
network calls, no keys.

## License

MIT
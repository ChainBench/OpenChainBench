# reserve-report-freshness

How fresh are the reserve reports behind the biggest stablecoins and exchanges, and has any sealed report been changed or pulled?

This harness reads [Aevum Watch](https://aevumprotocol.io/watch), which checks each issuer's public attestation page daily. Every report file it finds is fingerprinted (keccak-256) and sealed on Ethereum the day it was first seen, so "first seen" dates can be checked on-chain rather than taken on trust.

Issuers covered: Circle (USDC), Tether (USDT), Paxos (PYUSD, USDG, USDP), Kraken (proof of reserves).

## Metrics

Durations are raw seconds (spec unit `sec`; the site formats them as days). All per-issuer gauges carry `provider` (Watch source id), `issuer`, `asset` and `region="global"`.

| Metric | Meaning |
|---|---|
| `ocb_reserve_publication_lag_seconds` | Seconds from the end of the period the newest report covers to when the Watch first saw it published. Lower is better. Only emitted for reports the Watch saw appear (not the ones already online when it started), and it is an upper bound because the Watch checks once a day. |
| `ocb_reserve_report_age_seconds` | Seconds since the end of the period covered by the newest report. |
| `ocb_reserve_report_seen_age_seconds` | Seconds since the Watch first saw the newest report. |
| `ocb_reserve_reports_sealed` | Report files from this issuer sealed on Ethereum. |
| `ocb_reserve_report_change_events` | Confirmed events where a sealed file changed or disappeared after sealing (new reports are not counted here). Expected 0. |
| `ocb_reserve_report_latest_found` / `ocb_reserve_report_latest_sealed` | 1 if the newest listed report is in the record set / sealed. |
| `ocb_reserve_report_valid` | 1 if the newest report's inputs are usable: strict UTC timestamps, period end in the past, first seen after the period end, and a `backfilled` flag. Also 0 for a declared issuer that watch.json doesn't list. On 0 the age, seen-age and lag are not exported, so a bad input can't rank; the spec's success rate reads this gauge, so the row shows as unresponsive instead of disappearing. |
| `ocb_reserve_report_valid_timestamp_seconds` | When the Watch JSON was last rebuilt, exported per issuer only while its row is valid. The spec's freshness metric: an issuer whose row turns invalid, or a Watch that stops rebuilding, alerts once per issuer. |
| `ocb_reserve_watch_updated_timestamp_seconds` | When the Watch JSON was last rebuilt. Not exported if `updatedAt` is in the future. |
| `ocb_reserve_harness_last_success_timestamp_seconds`, `ocb_reserve_harness_poll_errors_total` | Harness health. |

## Run

```bash
go run .                # Go 1.24+, standard library only; :2112/metrics and /healthz
curl localhost:2112/metrics
go test ./...           # fixtures in testdata/ (live-data shape + edge cases)
```

Env vars (all optional): `SOURCE_URL` (default `https://aevumprotocol.io/watch.json`), `PORT` (2112), `POLL_SECONDS` (3600, minimum 60), `TIMEOUT_MS` (10000, minimum 1000). Until the first poll succeeds the harness retries every minute. A poll fails, and the last good copy is kept, on a non-200 status, a body that isn't a JSON object, or a `sources`, `records` or `changes` that is missing, null or not an array. `/healthz` is green only while the last good poll is less than three poll intervals old.

Docker: `docker build -t reserve-report-freshness . && docker run -p 2112:2112 reserve-report-freshness`

## Hosting

Aevum Protocol hosts the scrape target at `https://app.aevumprotocol.io/ocb/reserve-report-freshness/metrics`, running a JavaScript port of the same compute and render logic (the hourly poll is replaced by a short in-memory cache of watch.json); the port is checked against the fixtures in `testdata/`. The Docker image and `railway.toml` are here so anyone can run their own copy and compare.

## Limits

- A seal proves what file was published and when it was first seen. It does not prove the reserves exist or are enough.
- The period end and the backfilled flag come from watch.json (`periodEnd`, `backfilled`); the harness never parses labels. Ages are computed at scrape time from the last good copy, so they keep growing between polls; `ocb_reserve_watch_updated_timestamp_seconds` shows how old that copy is. Reports that were already online when monitoring began (`backfilled: true`) get no publication lag, because their first-seen time is the start of monitoring, not the issuer's publication.
- One public GET per poll; no keys, wallets or writes.

Maintained by Aevum Protocol. MIT license.

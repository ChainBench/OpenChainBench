/**
 * Server-side helper for the /perps hub page. Reads the `perp_venue_*`
 * gauges exposed by the cross-venue perp cohort harness, plus a handful
 * of cross-bench gauges already in prod:
 *   - perp_fees_all_in_bps{venue, asset}      (bench perp-fees, № 007)
 *   - perp_venue_funding_24h_bps{venue, asset}  (perp-cohort-stats harness, via Mobula funding aggregator, 12 venues)
 *   - perp_funding_hold_24h_bps{venue, asset}   (bench perp-funding № 036, 7 venues, kept as fallback)
 *
 * The harness publishes one series per venue. Slugs that the harness
 * does not cover yet still render in the leaderboard with every numeric
 * field nulled, so the page degrades gracefully before the cohort
 * harness goes live.
 *
 * Shape mirrors `pm-stats.ts` exactly so the hub composes the same way
 * as /prediction-markets: one server fetch, one client tab swap.
 */

import { unstable_cache } from "next/cache";
import { Prometheus } from "@/lib/prometheus";
import {
  readCohortSnapshot,
  writeCohortSnapshot,
} from "@/lib/cohort-snapshot";

// "onchain": DEX (orderbook or pool settled on a chain). "regulated": a
// licensed exchange with a margin account (Kalshi, CFTC DCM). "cex": a
// centralised book whose volume, OI and market count are what it reports
// to CoinGecko (not an OpenChainBench measurement), kept behind the hub's
// venue-type selector as the reference next to the measured rows.
export type PerpVenueType = "onchain" | "regulated" | "cex";

// Re-exported so server callers keep one import, and so the client can
// take it from perp-notional-scope without pulling this module's
// Prometheus client (and its node:dns guard) into the browser bundle.
import { NOTIONAL_NOT_COMPARABLE } from "@/lib/perp-notional-scope";
// Re-exported too: callers of this module should not have to know the
// constant moved, and a bare `export ... from` would not put it in this
// module's own scope, which two call sites below need.
export { NOTIONAL_NOT_COMPARABLE };

/**
 * Venues whose market count is measured but not comparable, so nothing on the
 * site ranks them on it. The adjacent rule to NOTIONAL_NOT_COMPARABLE, and it
 * exists for the same reason: the figure is real, what it counts is not the
 * same thing.
 *
 * Nova: it runs the same software as Gains and serves the identical
 * 493-pair registry. Gains delists a pair by setting its max leverage
 * override to 0.001x rather than removing it; Gains carries that override on
 * 315 pairs and counts 178, Nova carries it on none, and 40 of Nova's pairs
 * have no override entry at all (both read 2026-10-22). So Nova's 493 is the
 * catalog it inherited, not a book anyone has confirmed is openable, and
 * ranking it would publish "Nova lists 2.8x the markets of Gains" off the
 * same list. bench 116 carries the row with `unranked: Registry unpruned`
 * and this set is what keeps the product-page card agreeing with it.
 */
export const MARKET_COUNT_NOT_COMPARABLE = new Set(["nova"]);

export type PerpVenueRow = {
  slug: string;
  name: string;
  chain: string;
  venueType: PerpVenueType;
  volume24h: number | null;
  volume30d: number | null;
  openInterest: number | null;
  fees30d: number | null;
  activeMarkets: number | null;
  topMarketVolume24h: number | null;
  health: number | null;
  /** All-in bps to open a $1000 ETH 10x long (from perp-fees bench). */
  allInFeeBpsEth: number | null;
  /** Funding cost in bps to hold a $1000 ETH long 24h (from perp-funding bench). */
  funding24hBpsEth: number | null;
  figureAgeSec?: PerpFigureAges;
};

type PerpFigureAges = {
  volume24h: number | null;
  volume30d: number | null;
  openInterest: number | null;
  fees30d: number | null;
  activeMarkets: number | null;
};

/**
 * One row per venue for the "By asset" tab. Per-asset funding columns
 * map to `perp_venue_funding_24h_bps{venue, asset}` and the fee column
 * stays on the perp-fees bench (only published for ETH today, hence the
 * single `feeEthBps` field). Any cell may be null when the harness has
 * not published that venue/asset pair yet; the table renders "-" in
 * that case.
 */
export type PerpAssetRow = {
  slug: string;
  name: string;
  fundingBtc: number | null;
  fundingEth: number | null;
  fundingSol: number | null;
  feeEthBps: number | null;
};

export type PerpCohortSummary = {
  venues: PerpVenueRow[];
  totals: {
    cohortVolume30d: number;
    cohortOpenInterest: number;
    /** Venues measured, including those whose notional is not comparable.
     *  This is a coverage count and feeds the "N of M" card. */
    trackedVenues: number;
    /** Venues actually summed into cohortVolume30d, which is the number a
     *  sentence about 30-day volume means. */
    volumeRankedVenues: number;
    avgFunding24hEth: number | null;
  };
  asOf: number;
};

type VenueSeed = {
  slug: string;
  name: string;
  chain: string;
  venueType: PerpVenueType;
};

/**
 * The venue that leads the cohort on 30-day volume, for every surface that
 * says so in a sentence.
 *
 * The meta description, the page lede, the page FAQ and the Markdown view each
 * built `sort by volume30d of everything that is not a CEX` on their own, so
 * one exclusion had to be added in four places or in none. It was added in
 * none.
 */
export function perpVolumeRanking(
  venues: PerpVenueRow[] | undefined,
): PerpVenueRow[] {
  return (venues ?? [])
    .filter((v) => v.venueType !== "cex" && !NOTIONAL_NOT_COMPARABLE.has(v.slug))
    .filter((v) => v.volume30d != null)
    .slice()
    .sort(
      (a, b) =>
        (b.volume30d ?? -1) - (a.volume30d ?? -1) || a.name.localeCompare(b.name),
    );
}

/** First of that ranking. Every position a sentence names comes from the same
 *  list: taking the lead from here and the runner-up from an unfiltered index
 *  would have printed one venue twice. */
export function perpVolumeLead(
  venues: PerpVenueRow[] | undefined,
): PerpVenueRow | null {
  return perpVolumeRanking(venues)[0] ?? null;
}

/**
 * Cohort seed. Order is the default leaderboard order before any
 * sort, and the slugs match the labels the harness publishes against
 * (`perp_venue_volume_24h_usd{venue="hyperliquid"}` etc.).
 */
export const PERP_VENUES: VenueSeed[] = [
  { slug: "hyperliquid", name: "Hyperliquid", chain: "Hyperliquid L1", venueType: "onchain" },
  { slug: "lighter",     name: "Lighter",     chain: "Lighter L2",    venueType: "onchain" },
  { slug: "gmx-v2",      name: "GMX",         chain: "Arbitrum",      venueType: "onchain" },
  { slug: "gains",       name: "Gains",         chain: "Arbitrum",    venueType: "onchain" },
  // Nova runs the same software as Gains on Arbitrum, read from its
  // own backend rather than from Gains'. Distinct venue, distinct numbers.
  { slug: "nova",        name: "Nova",          chain: "Arbitrum",    venueType: "onchain" },
  { slug: "dydx",        name: "dYdX v4",     chain: "Cosmos",        venueType: "onchain" },
  { slug: "nado",        name: "Nado",        chain: "Ink",           venueType: "onchain" },
  { slug: "paradex",     name: "Paradex",     chain: "Starknet",      venueType: "onchain" },
  { slug: "aster",       name: "Aster",       chain: "BNB Chain",     venueType: "onchain" },
  { slug: "edgex",       name: "EdgeX",       chain: "StarkEx",        venueType: "onchain" },
  { slug: "extended",    name: "Extended",    chain: "Starknet",      venueType: "onchain" },
  { slug: "aevo",        name: "Aevo",        chain: "OP Stack",      venueType: "onchain" },
  { slug: "pacifica",    name: "Pacifica",    chain: "Solana",        venueType: "onchain" },
  { slug: "ostium",      name: "Ostium",      chain: "Arbitrum",      venueType: "onchain" },
  { slug: "grvt",        name: "GRVT",        chain: "zkSync",        venueType: "onchain" },
  { slug: "polymarket",  name: "Polymarket",  chain: "Polygon",       venueType: "onchain" },
  { slug: "synfutures", name: "SynFutures", chain: "Base, Arbitrum", venueType: "onchain" },
  { slug: "kiloex",     name: "KiloEx",     chain: "BSC, Base, opBNB", venueType: "onchain" },
  { slug: "orderly",    name: "Orderly",    chain: "Multi-chain",   venueType: "onchain" },
  { slug: "backpack",   name: "Backpack",   chain: "Solana",        venueType: "onchain" },
  { slug: "kalshi",     name: "Kalshi",     chain: "US, CFTC DCM",  venueType: "regulated" },
  { slug: "vest",       name: "Vest",       chain: "Vest zk appchain", venueType: "onchain" },
  { slug: "standx",     name: "StandX",     chain: "BNB Chain",     venueType: "onchain" },
  { slug: "ours",       name: "Ours",       chain: "BNB Chain",     venueType: "onchain" },
  { slug: "apex",       name: "ApeX Omni",  chain: "Omnichain",     venueType: "onchain" },
  { slug: "jupiter",    name: "Jupiter Perps", chain: "Solana",     venueType: "onchain" },
  { slug: "papertrade", name: "Papertrade", chain: "Hyperliquid",   venueType: "onchain" },
  { slug: "lighter-rh", name: "Lighter RH", chain: "Lighter L2, Robinhood", venueType: "onchain" },
  { slug: "trade-xyz",  name: "trade.xyz",  chain: "Hyperliquid HIP-3", venueType: "onchain" },
  // Ondo Perps, live since June 2026: matching runs off-chain in Intel SGX
  // enclaves, custody is on-chain on Ethereum and Arbitrum, collateral is USDC
  // and Ondo's tokenised stocks. Read from its own API (api.ondoperps.xyz),
  // not from a CEX aggregator, and already a ranked provider on bench 041 and
  // bench 271, so it sits in the DEX cohort those boards already count it in.
  // perp_venue_oi_usd has carried it all along and this seed list did not,
  // which is why /perps and the /capital open-interest table both dropped a
  // venue holding about $89M of open interest on $126M of 24h volume
  // (2026-09-29). Variational is the other venue in the gauge and not here,
  // deliberately: perp-cohort-stats does not read the public stats endpoint
  // bench 007 uses, so its open interest comes from DefiLlama alone and it
  // has no volume, market count or top market here. It comes in when the
  // harness reads that endpoint.
  { slug: "ondo",       name: "Ondo Perps", chain: "Ethereum and Arbitrum custody", venueType: "onchain" },
  { slug: "binance",    name: "Binance",    chain: "Offchain",      venueType: "cex" },
  { slug: "okx",        name: "OKX",        chain: "Offchain",      venueType: "cex" },
  { slug: "bybit",      name: "Bybit",      chain: "Offchain",      venueType: "cex" },
  { slug: "gate",       name: "Gate",       chain: "Offchain",      venueType: "cex" },
  { slug: "coinbase",   name: "Coinbase International", chain: "Offchain", venueType: "cex" },
  { slug: "bitget",     name: "Bitget",     chain: "Offchain",      venueType: "cex" },
  { slug: "deribit",    name: "Deribit",    chain: "Offchain",      venueType: "cex" },
  { slug: "kraken",     name: "Kraken",     chain: "Offchain",      venueType: "cex" },
  { slug: "kucoin",     name: "KuCoin",     chain: "Offchain",      venueType: "cex" },
  { slug: "mexc",       name: "MEXC",       chain: "Offchain",      venueType: "cex" },
];

/** PROMETHEUS_URL when the process can reach Prom (the worker); null on
 *  Vercel, where every reader goes through the worker-written snapshots. */
export function promUrl(): string | null {
  return process.env.PROMETHEUS_URL?.trim() || null;
}

/** Upstash key under which the cron writer parks the live cohort snapshot.
 *  Bumped any time the PerpCohortSummary shape changes so a stale-shape
 *  blob from a previous deploy can never deserialize into a misaligned
 *  payload. The cohort-snapshot module appends its own `:v1` suffix. */
export const PERP_COHORT_KEY = "perp-cohort";

/**
 * Fetch the cohort in one Promise.all fan out. Returns null when Prom
 * is unreachable so the page can render a configuration banner instead
 * of a blank leaderboard. A reachable Prom with no series yet (harness
 * not yet deployed) returns a fully populated shape with every numeric
 * field nulled; the leaderboard shows dashes and the page still ships.
 *
 * Exported so the cron route can call the uncached Prom path directly
 * before parking the result in Upstash; the public reader (fetchPerpCohort)
 * goes through the snapshot layer + unstable_cache below.
 */
export async function fetchPerpCohortFresh(): Promise<PerpCohortSummary | null> {
  const url = promUrl();
  if (!url) return null;
  let prom: Prometheus;
  try {
    prom = new Prometheus(url);
  } catch {
    return null;
  }

  const [
    vol24h,
    vol30d,
    oi,
    fees30d,
    activeMarkets,
    topMarketVol24h,
    health,
    allInFeeEth,
    funding24hEth,
    figureStamps,
  ] = await Promise.all([
    queryVector(prom, `perp_venue_volume_24h_usd`),
    queryVector(prom, `perp_venue_volume_30d_usd or (avg_over_time(perp_venue_volume_24h_usd[30d]) * 30)`),
    queryVector(prom, `perp_venue_oi_usd`),
    queryVector(prom, `perp_venue_fees_30d_usd`),
    queryVector(prom, `perp_venue_active_markets`),
    queryVector(prom, `perp_venue_top_market_volume_24h_usd`),
    queryVector(prom, `perp_venue_health`),
    // 24h average of the cross-venue all-in-fee bench (007), ETH only,
    // keyed by venue. Picks up Lighter, Hyperliquid, dYdX, GMX, gains.
    // The harness venue slug for GMX is "gmx" not "gmx-v2"; the row
    // mapping below aliases gmx → gmx-v2 so the bench number shows up
    // on the right leaderboard line.
    queryVector(
      prom,
      `avg_over_time(perp_fees_all_in_bps{chain="ETH"}[24h])`,
    ),
    // 24h average of the cross-venue funding feed (perp-cohort-stats
    // harness via Mobula), ETH only. Covers 12 venues. Falls back to
    // the perp-funding bench (036, 7 venues) via PromQL `or` so any
    // venue the harness has not picked up yet still surfaces a value.
    //
    // Mask risk (P1, audit 2026-06): PromQL `or` hides any RHS series
    // whose label set already appears on the LHS. Today the two series
    // share only `{venue, asset}` labels, and `perp_venue_funding_24h_bps`
    // is the authoritative source (12 venues) while `perp_funding_hold_24h_bps`
    // covers a disjoint 7-venue subset published by bench 036. As long
    // as the LHS stays the broader feed and the RHS keeps the same
    // label keys, the `or` behaves as expected and the fallback only
    // fires for venues missing on the LHS. If either harness ever emits
    // an extra label that overlaps (e.g. `region` or `instance`), the
    // mask will silently swallow the fallback. The clean fix is to
    // deprecate `perp_funding_hold_24h_bps` once the cohort harness
    // covers all 16 venues; until then keep the `or` and audit RHS
    // visibility via /diag/perp-funding-coverage.
    queryVector(
      prom,
      `avg_over_time(perp_venue_funding_24h_bps{asset="ETH"}[24h]) or avg_over_time(perp_funding_hold_24h_bps{asset="ETH"}[24h])`,
    ),
    queryVector(
      prom,
      "max by (venue, metric) " +
        "(last_over_time(perp_venue_metric_refresh_unix[1d]))",
    ),
  ]);

  const byVenue = new Map<string, PerpVenueRow>();
  for (const v of PERP_VENUES) {
    byVenue.set(v.slug, {
      slug: v.slug,
      name: v.name,
      chain: v.chain,
      venueType: v.venueType,
      volume24h: null,
      volume30d: null,
      openInterest: null,
      fees30d: null,
      activeMarkets: null,
      topMarketVolume24h: null,
      health: null,
      allInFeeBpsEth: null,
      funding24hBpsEth: null,
    });
  }

  const apply = (
    series: { labels: Record<string, string>; value: number }[] | null,
    field: keyof Omit<
      PerpVenueRow,
      "slug" | "name" | "chain" | "venueType" | "figureAgeSec"
    >,
  ) => {
    for (const s of series ?? []) {
      const v = s.labels.venue;
      if (!v) continue;
      const row = byVenue.get(v);
      if (!row) continue;
      row[field] = s.value;
    }
  };

  apply(vol24h, "volume24h");
  apply(vol30d, "volume30d");
  apply(oi, "openInterest");
  apply(fees30d, "fees30d");
  apply(activeMarkets, "activeMarkets");
  apply(topMarketVol24h, "topMarketVolume24h");
  apply(health, "health");

  // perp-fees publishes the GMX line as venue="gmx"; the leaderboard
  // row is keyed gmx-v2. Map both labels onto the gmx-v2 row so the
  // bench number lands in the right column.
  for (const s of allInFeeEth ?? []) {
    const venueLabel = s.labels.venue;
    if (!venueLabel) continue;
    const targetSlug = venueLabel === "gmx" ? "gmx-v2" : venueLabel;
    const row = byVenue.get(targetSlug);
    if (!row) continue;
    row.allInFeeBpsEth = s.value;
  }

  for (const s of funding24hEth ?? []) {
    const venueLabel = s.labels.venue;
    if (!venueLabel) continue;
    const targetSlug = venueLabel === "gmx" ? "gmx-v2" : venueLabel;
    const row = byVenue.get(targetSlug);
    if (!row) continue;
    row.funding24hBpsEth = s.value;
  }

  const asOf = Math.floor(Date.now() / 1000);
  const vol30dFromGauge = new Set(
    (vol30d ?? [])
      .filter((s) => s.labels.__name__ === "perp_venue_volume_30d_usd")
      .map((s) => s.labels.venue),
  );
  const figureAges = figureAgesByVenue(figureStamps, asOf, vol30dFromGauge);
  for (const [slug, ages] of figureAges) {
    const row = byVenue.get(slug);
    if (row) row.figureAgeSec = ages;
  }

  const venues = [...byVenue.values()];
  let cohortVolume30d = 0;
  let cohortOpenInterest = 0;
  let trackedVenues = 0;
  let volumeRankedVenues = 0;
  for (const r of venues) {
    // Totals describe the measured cohort (DEX and regulated); the CEX
    // reference rows are venue-reported and sit behind the hub selector.
    if (r.venueType === "cex") continue;
    if (r.volume30d != null) {
      trackedVenues += 1;
      // The same exclusion the ranking uses. Keeping Papertrade out of the
      // leader (#3090) and inside the sum left a card a reader could not
      // reconcile with the leader it names. Read at 2026-10-21T19:34Z: 28
      // rows summing 2,927.75B of which Papertrade was 2,425.93B, 82.9
      // percent, against 501.82B for the other 27 and 175.16B for the
      // largest of them. The card overstated the cohort by 5.8 times.
      if (!NOTIONAL_NOT_COMPARABLE.has(r.slug)) {
        cohortVolume30d += r.volume30d;
        volumeRankedVenues += 1;
      }
    }
    // Open interest keeps every venue, deliberately. Turnover on a house LP
    // at up to 1000x with no fees is not the cohort's quantity, but a
    // snapshot of open positions is the same measurement everywhere. The
    // magnitudes agree: in the same read Papertrade held 233M of the 19.92B
    // total, 1.2 percent, where its volume was 82.9. Nothing to correct.
    if (r.openInterest != null) cohortOpenInterest += r.openInterest;
  }
  const fundingValues = venues
    .filter((r) => r.venueType !== "cex")
    .map((r) => r.funding24hBpsEth)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const avgFunding24hEth = fundingValues.length
    ? fundingValues.reduce((s, v) => s + v, 0) / fundingValues.length
    : null;

  return {
    venues,
    totals: {
      cohortVolume30d,
      cohortOpenInterest,
      trackedVenues,
      volumeRankedVenues,
      avgFunding24hEth,
    },
    asOf,
  };
}

/**
 * Snapshot-first cohort reader. Order of preference:
 *   1. Upstash blob written by the materialize worker after every sweep.
 *      A live blob (asOf within the 10 min window) is the fast path; this
 *      is the common case whenever the worker is running.
 *   2. Live Prom fetch via fetchPerpCohortFresh(). Used when the blob is
 *      missing (first deploy, blob expired, creds unconfigured) or stale
 *      (writer dead for > 10 min). On a successful live fetch we also
 *      write the result back so the next reader on this lambda hits the
 *      snapshot path instead of paying another Prom round-trip.
 *   3. null. Returned only when both paths fail; the page already handles
 *      this with a "data temporarily unavailable" banner.
 *
 * The whole thing is wrapped in unstable_cache below so concurrent
 * requests in the same lambda collapse onto one Upstash GET / one Prom
 * fan-out.
 */
async function fetchPerpCohortRaw(): Promise<PerpCohortSummary | null> {
  const snapshot = await readCohortSnapshot<PerpCohortSummary>(
    PERP_COHORT_KEY,
  );
  // Fresh snapshot (written within the last 2 min) is the fast path.
  if (snapshot && snapshot.ageMs < 2 * 60 * 1000) {
    return snapshot.data;
  }
  // Snapshot stale or missing — try live Prom. On Vercel, promUrl()
  // returns null (VPS Prom is not publicly exposed), so this only
  // succeeds from the worker process.
  const fresh = await fetchPerpCohortFresh();
  if (fresh) {
    try {
      await writeCohortSnapshot(PERP_COHORT_KEY, fresh);
    } catch (err) {
      console.warn(
        `perp-cohort writeback failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return fresh;
  }
  // Both paths failed. Serve the stale snapshot as a last resort so a
  // brief worker hiccup or Vercel cache-miss race doesn't blank the
  // page. Cap at 10 min: beyond that we surface "unavailable" so a
  // sustained worker outage is still visible.
  if (snapshot && snapshot.ageMs < 10 * 60 * 1000) {
    console.warn(
      `perp-cohort: serving stale snapshot (${Math.round(snapshot.ageMs / 1000)}s old)`,
    );
    return snapshot.data;
  }
  return null;
}

const fetchPerpCohortCached = unstable_cache(
  async () => {
    const data = await fetchPerpCohortRaw();
    // Throw on null so unstable_cache does not store a cached null —
    // a single worker hiccup would otherwise blank the page for the
    // full 60 s revalidate window. The public wrapper catches and
    // returns null so the page still renders its fallback banner.
    if (data === null) throw new Error("perp-cohort-unavailable");
    return data;
  },
  ["perp-cohort-v1"],
  { revalidate: 300, tags: ["perp-cohort"] },
);

export async function fetchPerpCohort(): Promise<PerpCohortSummary | null> {
  try {
    return await fetchPerpCohortCached();
  } catch {
    return null;
  }
}

/**
 * Per-asset cross-venue funding matrix for the "By asset" tab on /perps.
 * Pivots the harness gauge `perp_venue_funding_24h_bps{venue, asset}`
 * into one row per venue with three funding columns (BTC, ETH, SOL)
 * plus the perp-fees all-in ETH column from bench 007.
 *
 * Returns [] (never null) when Prom is unreachable or empty so the tab
 * can render a "data warming up" placeholder without throwing. Wrapped
 * in `unstable_cache` (tag `perp-by-asset`, 120s revalidate) so the
 * three asset columns plus the fee column round-trip Prom at most once
 * every two minutes regardless of page traffic.
 */
export async function fetchPerpByAssetMatrixFresh(): Promise<PerpAssetRow[]> {
  const url = promUrl();
  if (!url) return [];
  let prom: Prometheus;
  try {
    prom = new Prometheus(url);
  } catch {
    return [];
  }

  const [funding, feeEth] = await Promise.all([
    // 24h average of the cross-venue funding feed, all assets in one
    // shot. The harness publishes `{venue, asset}` so the pivot below
    // splits BTC, ETH and SOL into separate columns. Falls back to the
    // perp-funding bench (036) per venue/asset for cells the cohort
    // harness has not picked up yet.
    queryVector(
      prom,
      `avg_over_time(perp_venue_funding_24h_bps{asset=~"BTC|ETH|SOL"}[24h]) or avg_over_time(perp_funding_hold_24h_bps{asset=~"BTC|ETH|SOL"}[24h])`,
    ),
    // All-in fee column, ETH only (perp-fees publishes ETH today; BTC
    // and SOL are on the roadmap). Mirrors the cohort fetcher's
    // gmx → gmx-v2 alias treatment.
    queryVector(
      prom,
      `avg_over_time(perp_fees_all_in_bps{chain="ETH"}[24h])`,
    ),
  ]);

  const byVenue = new Map<string, PerpAssetRow>();
  for (const v of PERP_VENUES) {
    // Measured venues only: the CEX rows have Mobula funding series for
    // these assets and would otherwise land here unlabelled, outside the
    // venue-type selector (which filters the venues tab, not this one).
    if (v.venueType === "cex") continue;
    byVenue.set(v.slug, {
      slug: v.slug,
      name: v.name,
      fundingBtc: null,
      fundingEth: null,
      fundingSol: null,
      feeEthBps: null,
    });
  }

  for (const s of funding ?? []) {
    const venueLabel = s.labels.venue;
    const assetLabel = s.labels.asset;
    if (!venueLabel || !assetLabel) continue;
    const targetSlug = venueLabel === "gmx" ? "gmx-v2" : venueLabel;
    const row = byVenue.get(targetSlug);
    if (!row) continue;
    if (assetLabel === "BTC") row.fundingBtc = s.value;
    else if (assetLabel === "ETH") row.fundingEth = s.value;
    else if (assetLabel === "SOL") row.fundingSol = s.value;
  }

  for (const s of feeEth ?? []) {
    const venueLabel = s.labels.venue;
    if (!venueLabel) continue;
    const targetSlug = venueLabel === "gmx" ? "gmx-v2" : venueLabel;
    const row = byVenue.get(targetSlug);
    if (!row) continue;
    row.feeEthBps = s.value;
  }

  // Drop venues with no signal at all so the tab does not pad rows of
  // dashes for venues the harness has not picked up yet. The cohort
  // tab keeps the full list (it has chain + venueType to render even
  // empty); the by-asset tab is denser and benefits from omission.
  return [...byVenue.values()].filter(
    (r) =>
      r.fundingBtc != null ||
      r.fundingEth != null ||
      r.fundingSol != null ||
      r.feeEthBps != null,
  );
}

const PERP_BY_ASSET_KEY = "perp-by-asset";

// Snapshot-first, mirroring fetchPerpCohortRaw: Vercel has no
// PROMETHEUS_URL (the VPS Prom is not public), so the live path only
// works for the worker; readers get the worker-written blob.
async function fetchPerpByAssetMatrixRaw(): Promise<PerpAssetRow[]> {
  const snapshot = await readCohortSnapshot<PerpAssetRow[]>(PERP_BY_ASSET_KEY);
  if (snapshot && snapshot.ageMs < 2 * 60 * 1000 && Array.isArray(snapshot.data) && snapshot.data.length > 0) {
    return snapshot.data;
  }
  const fresh = await fetchPerpByAssetMatrixFresh();
  if (fresh.length > 0) {
    try {
      await writeCohortSnapshot(PERP_BY_ASSET_KEY, fresh);
    } catch (err) {
      console.warn(
        `perp-by-asset writeback failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    return fresh;
  }
  // Prom failed — serve stale snapshot up to 10 min rather than empty.
  if (snapshot && snapshot.ageMs < 10 * 60 * 1000 && Array.isArray(snapshot.data) && snapshot.data.length > 0) {
    console.warn(
      `perp-by-asset: serving stale snapshot (${Math.round(snapshot.ageMs / 1000)}s old)`,
    );
    return snapshot.data;
  }
  return fresh;
}

const fetchPerpByAssetMatrixCached = unstable_cache(
  async () => {
    const data = await fetchPerpByAssetMatrixRaw();
    // Don't cache an empty result — same rationale as perp-cohort above.
    if (data.length === 0) throw new Error("perp-by-asset-unavailable");
    return data;
  },
  ["perp-by-asset-matrix-v2"],
  { revalidate: 300, tags: ["perp-by-asset"] },
);

export async function fetchPerpByAssetMatrix(): Promise<PerpAssetRow[]> {
  try {
    return await fetchPerpByAssetMatrixCached();
  } catch {
    return [];
  }
}

function figureAgesByVenue(
  series: { labels: Record<string, string>; value: number }[] | null,
  asOf: number,
  vol30dFromGauge: ReadonlySet<string>,
): Map<string, PerpFigureAges> {
  const stamps = new Map<string, Map<string, number>>();
  for (const s of series ?? []) {
    const { venue, metric } = s.labels;
    if (!venue || !metric) continue;
    const byMetric = stamps.get(venue) ?? new Map<string, number>();
    byMetric.set(metric, s.value);
    stamps.set(venue, byMetric);
  }
  const out = new Map<string, PerpFigureAges>();
  for (const [venue, byMetric] of stamps) {
    const age = (metric: string) => {
      const stamp = byMetric.get(metric);
      return stamp == null ? null : Math.max(0, asOf - stamp);
    };
    out.set(venue, {
      volume24h: age("volume_24h"),
      volume30d: age(
        vol30dFromGauge.has(venue) ? "volume_30d" : "volume_24h",
      ),
      openInterest: age("oi"),
      fees30d: age("fees_30d"),
      activeMarkets: age("active_markets"),
    });
  }
  return out;
}

/**
 * Tiny vector helper mirroring pm-stats.ts. Kept local so this module
 * stays self contained; the broader Prometheus client only exposes
 * scalars.
 */
async function queryVector(
  prom: Prometheus,
  promql: string,
): Promise<{ labels: Record<string, string>; value: number }[] | null> {
  try {
    const res = await prom.query(promql);
    if (res.resultType !== "vector") return [];
    return res.result
      .map((r) => ({
        labels: r.metric,
        value: Number(r.value[1]),
      }))
      .filter((r) => Number.isFinite(r.value));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(
      `prom.queryVector failed (${reason}) for query: ${promql.slice(0, 200)}`,
    );
    return null;
  }
}

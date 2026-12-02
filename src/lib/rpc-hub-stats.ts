/**
 * Server-side helper for the /rpc hub page. Aggregates every per-chain
 * RPC bench (spec slug ending in `-rpc`, currently 044-053) into one
 * cross-chain snapshot: best provider per chain, best provider per
 * probe region, the full provider field per chain, and a provider
 * pivot (which provider covers which chains, at what rank).
 *
 * Blob-only era: the builder reads ONLY the worker-published bench
 * blobs from the materialize store (`ocb:mat:v1:<slug>:<sig>:current`),
 * never Prometheus. The materialize worker calls the builder after its
 * tier sweeps and parks the result under the `ocb:cohort:rpc-hub:v1`
 * envelope; the page reads that envelope first and, on a miss, rebuilds
 * from the same bench blobs (still zero Prom traffic) so the hub works
 * even before the worker's next deploy.
 *
 * The chain list is derived from the spec directory (every slug ending
 * `-rpc`), so adding an eleventh chain bench lights up here with no
 * code change.
 */

import { unstable_cache } from "next/cache";
import {
  cohortSnapshotConfigured,
  readCohortSnapshot,
  writeCohortSnapshot,
} from "@/lib/cohort-snapshot";
import {
  filterSig,
  loadSpecsUncached,
} from "@/lib/materialize/load";
import { REMOVED_BENCH_SLUGS } from "@/lib/removed-benches";
import { readMaterialized, storeConfigured } from "@/lib/materialize/store";
import { loadSnapshotFromBlob } from "@/lib/bench-blob";
import { chainLabelForSlug } from "@/lib/chains";
import { matchesChainSlug } from "@/lib/chain-aliases";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import {
  RPC_REGION_KEYS,
  beatsHeadline,
  buildPivot,
  byHeadline,
  isHeadlineReading,
  round1,
  round2,
  type RpcHubChain,
  type RpcHubCohort,
  type RpcHubSnapshot,
  type RpcRegionBest,
  type RpcRegionKey,
} from "@/lib/rpc-hub-shape";

export { RPC_REGION_KEYS };
export {
  RPC_REGION_LABELS,
  buildPivot,
  scopeCohortToRegion,
} from "@/lib/rpc-hub-shape";
export type {
  RpcHubChain,
  RpcHubCohort,
  RpcHubPivotRow,
  RpcHubProvider,
  RpcHubSnapshot,
  RpcHubUnresponsiveProvider,
  RpcRegionBest,
  RpcRegionKey,
} from "@/lib/rpc-hub-shape";
import type { Spec } from "@/lib/spec-schema";

/** `-rpc`-suffixed bench slugs that are NOT chain leaderboards and must
 *  never be pivoted into the /rpc cross-chain matrix. Right now this is
 *  bench 074 mev-protect-rpc, which measures MEV-protection endpoints
 *  (Flashbots, MEV Blocker, Blink, bloXroute, etc.) on the same probe
 *  methodology but as a distinct category — same JSON-RPC surface, a
 *  different SLA (send-tx privacy vs read speed), and pooling it with
 *  the per-chain public-read cluster would list "MEV Protect" as if it
 *  were a chain. Extend this set for future category `-rpc` benches
 *  (e.g. gateway-rpc, private-mempool-rpc). */
export const NON_CHAIN_RPC_SLUGS: ReadonlySet<string> = new Set([
  "mev-protect-rpc",
]);

/** Upstash key for the rpc-hub cohort blob, written by the materialize
 *  worker after every tier sweep. The cohort-snapshot module appends
 *  its own `:v1`. */
// v2: mev-protect filtered out (bench 074 is a category, not a chain).
//     The worker on VPS still writes to the v1 slot with the pre-fix
//     snapshot until its docker rebuild lands; changing the key here
//     forces Vercel to miss the stale blob and rebuild fresh using the
//     new NON_CHAIN_RPC_SLUGS filter. Worker will start writing to v2
//     after next rebuild; until then Vercel's fresh rebuild covers it.
// v3: `keyed` cohort (tier dimension, 2026-09-21). Same reasoning: a v2
//     blob from an older worker has no keyed field, so the hub would show
//     no selector until the worker rebuild; a fresh key makes Vercel
//     rebuild from the bench blobs, which already carry the tier variants.
//     The worker writes the same key (it imports this constant), so the
//     site reads the worker's snapshot again instead of rebuilding on
//     every cache miss: the two had drifted apart at v2 ("rpc-hub" on
//     the worker side, "rpc-hub-v2" here).
// v4: `keyedCold` cohort (the cold-start arm reaches the hub). Same reasoning
//     as v3: a v3 blob from an older worker has no keyedCold field, so the
//     third pill would stay hidden until the worker rebuild lands. A fresh key
//     makes Vercel rebuild from the bench blobs, which already carry the
//     `tier=keyed-cold` variants, and the worker writes this same constant.
// v5: `websocket` cohort (benches 296-304 reach the hub). Same reasoning as
//     v3 and v4: a v4 blob from an older worker has no websocket field, so
//     the pill would stay hidden for a full TTL behind a blob that can never
//     grow it. The worker imports this constant and writes the new shape
//     after its next rebuild.
// v6: `p95Ms` on the providers, `bestP95Ms` on the chains and `regionTails`
//     carrying each region variant's own p90/p95/p99. Same reasoning once
//     more: a v5 blob has none of those fields, so the p95 column and the
//     geo view's per-region tails would stay empty behind a blob that
//     cannot grow them, for a full TTL and then for as long as the worker
//     kept rewriting v5.
// v7: the WebSocket races publish a share of first pushes (%, higher is
//     better) instead of the lag behind the first push, and their chains
//     carry `unit` and `higherIsBetter`. A v6 blob ranks them ascending on
//     the new figure, which would crown the provider that wins the fewest
//     races, so it must not be served once the specs change.
export const RPC_HUB_KEY = "rpc-hub-v7";

/** Cap a series at `max` points so 10 chains of sparklines cannot bloat
 *  the cohort blob (Upstash + unstable_cache 2 MB ceilings). */
function downsample(series: number[], max = 48): number[] {
  if (series.length <= max) return series.map(round1);
  const out: number[] = [];
  for (let i = 0; i < max; i++) {
    out.push(round1(series[Math.floor((i * series.length) / max)]));
  }
  return out;
}

/** The unfiltered blob's extras.regions uses the harness's RegionPoint
 *  keys ("ap-southeast" for the Singapore probe); the spec's region
 *  dimension uses "sgp". Normalize onto the dimension values. */
function toRegionKey(raw: string): RpcRegionKey | null {
  if (raw === "ap-southeast" || raw === "sgp") return "sgp";
  if (raw === "us-east" || raw === "eu-west") return raw;
  return null;
}

/** Live rows only: augmentation marks dead providers `unavailable` with
 *  zeroed aggregates; those must never rank on the hub. */
/** The ranked live field, best first in the bench's own direction. A 0 p50
 *  is dropped unless the bench says 0 is a reading: on a race a provider that
 *  received blocks and never pushed one first reads 0%, and dropping it
 *  would hide the loser of the race. */
export function liveRows(
  bench: Pick<Benchmark, "results" | "higherIsBetter" | "zeroIsAValue">,
): ProviderResult[] {
  const order = byHeadline(bench.higherIsBetter);
  return bench.results
    .filter(
      (r) =>
        r.availability !== "unavailable" &&
        isHeadlineReading(r.ms.p50, bench.zeroIsAValue),
    )
    .sort((a, b) => order(a.ms.p50, b.ms.p50));
}

async function buildChain(spec: Spec, tier?: string): Promise<RpcHubChain | null> {
  // Access cohort: the headline one is the aggregate blob (sig ""); any
  // other tier lives at its own variant sig, and its region slices at
  // `region=<r>&tier=<t>` (filterSig sorts keys).
  const scope = tier ? { tier } : {};
  const baseSig = filterSig(scope);
  // Try CDN blob first (Phase 3), fall back to Redis via SRH.
  const snap =
    (await loadSnapshotFromBlob(spec.slug, baseSig)) ??
    (await readMaterialized(spec.slug, baseSig));
  if (!snap) return null;
  const bench = snap.bench;
  const rows = liveRows(bench);
  if (rows.length === 0) return null;

  // Per-provider per-region p50. Primary source: the unfiltered blob's
  // extras.regions (refreshed every tier-A sweep). Gap-fill from the
  // tier-B region variant blobs (sig "region=<r>"), whose headline p50
  // is the region-scoped aggregate for each provider.
  const regionP50: Record<string, Partial<Record<RpcRegionKey, number>>> = {};
  // The region variant's headline queries already carry region="<r>", so its
  // p90/p95/p99 are that region's tails and not a 3-region figure. Read them
  // here so the hub can publish a tail per edge location.
  const regionTails: Record<
    string,
    Partial<Record<RpcRegionKey, { p90?: number; p95?: number; p99?: number }>>
  > = {};
  for (const r of rows) {
    const points = bench.extras.regions?.[r.slug] ?? [];
    for (const pt of points) {
      const key = toRegionKey(pt.region);
      if (!key || !isHeadlineReading(pt.p50, bench.zeroIsAValue)) continue;
      (regionP50[r.slug] ??= {})[key] = round1(pt.p50);
    }
  }
  const variantSnaps = await Promise.all(
    RPC_REGION_KEYS.map(async (region) => {
      const sig = filterSig({ region, ...scope });
      // Try CDN blob first, fall back to Redis via SRH.
      return (
        (await loadSnapshotFromBlob(spec.slug, sig).catch(() => null)) ??
        (await readMaterialized(spec.slug, sig).catch(() => null))
      );
    }),
  );
  for (let i = 0; i < RPC_REGION_KEYS.length; i++) {
    const region = RPC_REGION_KEYS[i];
    const vsnap = variantSnaps[i];
    if (!vsnap) continue;
    for (const r of liveRows(vsnap.bench)) {
      const bucket = (regionP50[r.slug] ??= {});
      if (bucket[region] == null) bucket[region] = round1(r.ms.p50);
      const tail: { p90?: number; p95?: number; p99?: number } = {};
      // Each guarded the same way the headline tails are: a zero or a
      // non-finite value is Prometheus saying nothing, not a 0 ms answer.
      if (Number.isFinite(r.ms.p90) && r.ms.p90 > 0) tail.p90 = round1(r.ms.p90);
      if (r.ms.p95 != null && Number.isFinite(r.ms.p95) && r.ms.p95 > 0)
        tail.p95 = round1(r.ms.p95);
      if (Number.isFinite(r.ms.p99) && r.ms.p99 > 0) tail.p99 = round1(r.ms.p99);
      if (Object.keys(tail).length > 0) (regionTails[r.slug] ??= {})[region] = tail;
    }
  }

  // Best per region across the live field.
  const regions: Partial<Record<RpcRegionKey, RpcRegionBest>> = {};
  for (const region of RPC_REGION_KEYS) {
    let best: RpcRegionBest | null = null;
    for (const r of rows) {
      const v = regionP50[r.slug]?.[region];
      if (v == null) continue;
      if (!best || beatsHeadline(v, best.p50Ms, bench.higherIsBetter)) {
        best = { provider: r.slug, providerName: r.name, p50Ms: v };
      }
    }
    if (best) regions[region] = best;
  }

  const leader = rows[0];
  // "-rpc-ws" before "-rpc": the WebSocket benches live on their own slugs and
  // a trailing-only strip would leave the chain named "ethereum-rpc-ws", which
  // no chain registry resolves, so the hub would label the row by its slug.
  const chain = spec.slug.replace(/-rpc-ws$/, "").replace(/-rpc$/, "");
  // Dense series carry nulls for empty Prom buckets; the hub sparkline
  // blob stays numbers-only (48-pt cap, gap fidelity irrelevant there).
  const leaderSeries = bench.extras.series24h?.[leader.slug]?.filter(
    (v): v is number => v != null,
  );
  // Unresponsive rows are excluded from `rows` by liveRows (they carry
  // availability="unavailable" and zero latency), so they can't touch
  // best/fastest — surface count + identity/success for display-only
  // consumers (chains table, product pages).
  const unresponsiveRows = bench.results.filter((r) => r.unresponsive);

  return {
    chain,
    slug: spec.slug,
    name: chainLabelForSlug(chain) ?? chain,
    benchTitle: spec.title,
    providerCount: rows.length,
    ...(bench.unit === "pct" ? { unit: "pct" as const } : {}),
    ...(bench.higherIsBetter ? { higherIsBetter: true } : {}),
    // Declared cohort size: the page's thin gate (noindex under 3) counts
    // declared results, not live ones, so hub links must gate on this.
    declaredCount: bench.results.length,
    ...(unresponsiveRows.length > 0
      ? {
          unresponsiveCount: unresponsiveRows.length,
          unresponsive: unresponsiveRows.map((r) => ({
            provider: r.slug,
            name: r.name,
            ...(r.successRate != null && Number.isFinite(r.successRate)
              ? { successPct: round2(r.successRate) }
              : {}),
            ...(r.sampleSize != null
              ? { sampleSize: Math.round(r.sampleSize) }
              : {}),
          })),
        }
      : {}),
    best: { provider: leader.slug, providerName: leader.name, p50Ms: round1(leader.ms.p50) },
    bestP90Ms: Number.isFinite(leader.ms.p90) && leader.ms.p90 > 0 ? round1(leader.ms.p90) : undefined,
    bestP95Ms:
      leader.ms.p95 != null && Number.isFinite(leader.ms.p95) && leader.ms.p95 > 0
        ? round1(leader.ms.p95)
        : undefined,
    ...(() => {
      // Max archive depth across ALL providers + which providers hit it.
      // Fastest provider is often the pruned one (PublicNode etc), so
      // this column answers 'what's the deepest historical state I can
      // pull from ANY listed provider on this chain' and names them.
      let best = 0;
      for (const r of rows) {
        if (!r.archiveDepth || r.archiveDepth.supportedBlocks.length === 0) continue;
        const m = Math.max(...r.archiveDepth.supportedBlocks);
        if (m > best) best = m;
      }
      if (best === 0) return {} as const;
      const names = rows
        .filter((r) => r.archiveDepth?.supportedBlocks.includes(best))
        .map((r) => r.name);
      return { bestArchiveDepthBlocks: best, bestArchiveProviders: names } as const;
    })(),
    regions,
    providers: rows.map((r) => ({
      provider: r.slug,
      name: r.name,
      p50Ms: round1(r.ms.p50),
      p90Ms: Number.isFinite(r.ms.p90) && r.ms.p90 > 0 ? round1(r.ms.p90) : undefined,
      p95Ms:
        r.ms.p95 != null && Number.isFinite(r.ms.p95) && r.ms.p95 > 0
          ? round1(r.ms.p95)
          : undefined,
      p99Ms: Number.isFinite(r.ms.p99) && r.ms.p99 > 0 ? round1(r.ms.p99) : undefined,
      archiveDepth: r.archiveDepth,
      successPct:
        r.successRate != null && Number.isFinite(r.successRate) && r.successRate > 0
          ? round2(r.successRate)
          : undefined,
      sampleSize: r.sampleSize != null ? Math.round(r.sampleSize) : undefined,
      regions: regionP50[r.slug] ?? {},
      ...(regionTails[r.slug] ? { regionTails: regionTails[r.slug] } : {}),
    })),
    series:
      leaderSeries && leaderSeries.length > 1
        ? downsample(leaderSeries)
        : undefined,
    dataConfidence: bench.dataConfidence,
    updatedAt: new Date(bench.dataAsOf ?? snap.builtAt).toISOString(),
  };
}

/**
 * Build the rpc-hub snapshot from the worker-published bench blobs.
 * Store reads only, zero Prom queries — safe to call from both the
 * worker (cohort writer) and, as a cold-start fallback, from Vercel.
 * Returns null when the store is unconfigured or no `-rpc` bench blob
 * resolves (worker not yet sweeping the cluster).
 */
export async function buildRpcHubSnapshotFresh(): Promise<RpcHubSnapshot | null> {
  if (!storeConfigured()) return null;
  const specs = await loadSpecsUncached();
  const rpcSpecs = specs
    .filter((s) => s.slug.endsWith("-rpc") && !NON_CHAIN_RPC_SLUGS.has(s.slug))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  if (rpcSpecs.length === 0) return null;

  const cohortFor = async (specsIn: Spec[], tier?: string): Promise<RpcHubCohort | null> => {
    const settled = await Promise.allSettled(specsIn.map((s) => buildChain(s, tier)));
    const chains: RpcHubChain[] = [];
    for (let i = 0; i < settled.length; i++) {
      const r = settled[i];
      if (r.status === "fulfilled" && r.value) chains.push(r.value);
      else if (r.status === "rejected") {
        console.warn(
          `rpc-hub: ${specsIn[i].slug}${tier ? `/tier=${tier}` : ""} failed: ${
            r.reason instanceof Error ? r.reason.message : r.reason
          }`,
        );
      }
    }
    if (chains.length === 0) return null;
    chains.sort((a, b) => a.name.localeCompare(b.name));
    const providersPivot = buildPivot(chains);
    return {
      chains,
      providersPivot,
      totals: {
        chains: chains.length,
        uniqueProviders: providersPivot.length,
        regions: RPC_REGION_KEYS.length,
      },
    };
  };

  const publicCohort = await cohortFor(rpcSpecs);
  if (!publicCohort) return null;
  // The API-key cohort: only the chains whose spec declares the keyed
  // tier (nine on 2026-09-21), read from the `tier=keyed` variant blobs.
  const keyedSpecs = rpcSpecs.filter((s) =>
    (s.dimensions?.tier ?? []).some((t) => t.value === "keyed"),
  );
  const keyed = keyedSpecs.length > 0 ? await cohortFor(keyedSpecs, "keyed") : null;
  // The cold-start arm, same shape, read from the `tier=keyed-cold` variant
  // blobs. Selected on its own tier value rather than reusing keyedSpecs: a
  // spec can declare the keyed tier without declaring the cold one, which is
  // exactly the state the six Validation Cloud chains were in.
  const keyedColdSpecs = rpcSpecs.filter((s) =>
    (s.dimensions?.tier ?? []).some((t) => t.value === "keyed-cold"),
  );
  const keyedCold =
    keyedColdSpecs.length > 0 ? await cohortFor(keyedColdSpecs, "keyed-cold") : null;

  // The WebSocket race. Its own bench family, so it is selected from the spec
  // list directly rather than from rpcSpecs, which only holds slugs ending in
  // "-rpc" and therefore excludes these by construction.
  const wsSpecs = specs
    .filter((s) => s.slug.endsWith("-rpc-ws"))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  const websocket = wsSpecs.length > 0 ? await cohortFor(wsSpecs) : null;

  return {
    ...publicCohort,
    ...(keyed ? { keyed } : {}),
    ...(keyedCold ? { keyedCold } : {}),
    ...(websocket ? { websocket } : {}),
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Snapshot-first reader for the /rpc hub. Cohort blob (worker-written)
 * → rebuild from bench blobs + writeback → null. Both paths are
 * KV-only; the Vercel side never touches Prometheus. Null means the
 * page renders its "warming up" empty state.
 */
/** Prod-only gate on the worker-written snapshot. The worker builds the
 *  cohort blob from the FULL spec set (it runs outside Vercel, no
 *  VERCEL_ENV), so staging-pipeline chains like monad-rpc reach the
 *  shared KV; drop them at read time and recompute the pivot + totals
 *  so provider aggregates only span the chains actually shown. */
function gateSnapshotForProd(snap: RpcHubSnapshot): RpcHubSnapshot {
  if (process.env.VERCEL_ENV !== "production") return snap;
  const gateCohort = <T extends RpcHubCohort>(c: T): T => {
    const chains = c.chains.filter((ch) => !REMOVED_BENCH_SLUGS.has(ch.slug));
    if (chains.length === c.chains.length) return c;
    const providersPivot = buildPivot(chains);
    return {
      ...c,
      chains,
      providersPivot,
      totals: {
        ...c.totals,
        chains: chains.length,
        uniqueProviders: providersPivot.length,
      },
    };
  };
  const gated = gateCohort(snap);
  return {
    ...gated,
    ...(snap.keyed ? { keyed: gateCohort(snap.keyed) } : {}),
    ...(snap.keyedCold ? { keyedCold: gateCohort(snap.keyedCold) } : {}),
    ...(snap.websocket ? { websocket: gateCohort(snap.websocket) } : {}),
  };
}

async function fetchRpcHubRaw(): Promise<RpcHubSnapshot | null> {
  const snapshot = await readCohortSnapshot<RpcHubSnapshot>(RPC_HUB_KEY);
  if (snapshot) return gateSnapshotForProd(snapshot.data);
  const fresh = await buildRpcHubSnapshotFresh().catch(() => null);
  // No writeback on production: fresh is built from the prod-gated spec
  // set there, and the KV blob is shared with staging (worker + preview
  // deployments own its full-set content).
  if (
    fresh &&
    cohortSnapshotConfigured() &&
    process.env.VERCEL_ENV !== "production"
  ) {
    try {
      await writeCohortSnapshot(RPC_HUB_KEY, fresh);
    } catch (err) {
      console.warn(
        `rpc-hub writeback failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
  return fresh;
}

const fetchRpcHubCached = unstable_cache(
  fetchRpcHubRaw,
  // v4: prod-only gate drops staging-pipeline chains from the shared
  // worker blob at read time; env in key since the set differs per env.
  // v3: pivot rows gained medianSuccessPct/errors24h + per-chain
  // successPct/sampleSize; chains gained unresponsive[] rows.
  // v2: chains gained unresponsiveCount (unresponsive provider rows).
  // v5: purge sticky-null cache for /chains/<slug> RPC section (2026-07-24).
  //   Snapshot has all 44 chains + best=YES, but ChainRpcSection was returning
  //   null on every /chains/<slug> render (Fastest public RPC on <chain> text
  //   missing prod-wide). Bump busts the stuck v4 entry.
  // v7: snapshot carries the keyed cohort (tier dimension).
  // v8 (2026-09-30): lockstep with bench-unfiltered-v88. The keyed cohort on
  // the nine chain RPC benches gains GetBlock, and this snapshot holds the
  // per-chain keyed provider list the hub and /products read.
  // v9: the snapshot carries the cold-start cohort, so a v8 entry cached
  // before this change would hide the third pill for its whole TTL.
  // v10: the snapshot carries the WebSocket cohort.
  // v11: the snapshot carries p95 and the per-region tails; a v10 entry would
  // serve a shape without them for its whole TTL.
  // v12: provider names read Quicknode, not QuickNode.
  // v13: lockstep with RPC_HUB_KEY v7. The WebSocket cohort is a share of
  // first pushes ranked high to low; a v12 entry ranks the old lag.
  ["rpc-hub-cohort-v13", process.env.VERCEL_ENV === "production" ? "prod" : "all"],
  { revalidate: 300, tags: ["rpc-cohort"] },
);

export async function fetchRpcHub(): Promise<RpcHubSnapshot | null> {
  return fetchRpcHubCached();
}

/**
 * True when the provider would produce at least one row in
 * RpcProviderChainsSection: present in any chain's live providers[] or
 * its unresponsive[] rows. Reads the same cached snapshot the section
 * itself reads (fetchRpcHub is unstable_cache'd), so calling this from
 * a page that also renders the section costs no extra roundtrip. Used
 * to decide upfront whether the RPC domain gets a KPI pill.
 */
/**
 * Chain centric availability helper for /chains/<slug>: the hub row for
 * a site chain slug, or null when the chain has no `<chain>-rpc` bench
 * in the snapshot. Alias aware (matchesChainSlug), so a renamed site
 * slug still lands on a hub row carrying the legacy slug. Reads the
 * same cached snapshot as ChainRpcSection, so gating the RPC KPI pill
 * costs no extra roundtrip.
 */
export async function getRpcChainRow(
  siteChainSlug: string,
): Promise<RpcHubChain | null> {
  const snapshot = await fetchRpcHub();
  if (!snapshot) return null;
  return (
    snapshot.chains.find((c) => matchesChainSlug(c.chain, siteChainSlug)) ??
    null
  );
}

export async function hasRpcProviderData(slug: string): Promise<boolean> {
  const snapshot = await fetchRpcHub();
  if (!snapshot) return false;
  const inCohort = (c: RpcHubChain) =>
    c.providers.some((p) => p.provider === slug) ||
    c.unresponsive?.some((u) => u.provider === slug);
  // Deliberately not keyedCold: it carries the same vendors on the same
  // chains under `<vendor>-cold` slugs, which providers.ts folds onto the
  // vendor. Counting it would add no (provider, chain) pair that `keyed`
  // does not already have, and would hand a KPI pill to a measurement arm.
  return snapshot.chains.some(inCohort) || (snapshot.keyed?.chains.some(inCohort) ?? false);
}

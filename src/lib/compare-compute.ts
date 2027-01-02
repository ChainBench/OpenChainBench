/**
 * Pure data-composition helpers for the /compare/[slug] page.
 *
 * Extracted from `src/app/compare/[slug]/page.tsx` so the route can
 * focus on data fetching + JSX while the head-to-head computation lives
 * in a single, unit-testable module. No React, no fetch, no `unstable_cache`.
 * All inputs are plain values (Benchmark / Provider appearances) and
 * outputs are plain objects.
 */

import { loadBenchmark } from "@/lib/spec";
import {
  computeInputsHash,
  readPairCache,
  writePairCache,
} from "@/lib/compare-cache";
import { nonAllValues } from "@/lib/dimensions";
import type { ComparePair } from "@/data/compare-pairs";
import type { getProvider } from "@/lib/providers";
import { hasMeasuredP50 } from "@/lib/measured-value";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

export { nonAllValues };

export type Panel = {
  rank: number;
  p50: number;
  p99: number;
  sampleSize?: number;
};

export type BreakdownRow = {
  value: string;
  label: string;
  aP50: number;
  bP50: number;
  aWins: boolean;
  bWins: boolean;
};

/** One chain entry inside a chain x region matrix. Carries the chain
 *  aggregate row plus the per region sub-rows scoped to that chain.
 *  Rendered as two side by side rows (one per provider) with a column
 *  per region plus the chain aggregate column on the right. */
export type ChainRegionEntry = BreakdownRow & {
  regionRows: BreakdownRow[];
};

export type SharedBench = {
  slug: string;
  title: string;
  category: Benchmark["category"];
  unit: Benchmark["unit"];
  metric: string;
  higherIsBetter: boolean;
  lastRunAt: Benchmark["lastRunAt"];
  aResult: Panel;
  bResult: Panel;
  /** Aggregate winner side. "tie" when p50 are equal. */
  aggregateWinner: "a" | "b" | "tie";
  /** Per chain side by side rows, populated only for benches with
   *  `dimensions.chain` and where both providers have positive p50 in
   *  the filtered variant. */
  chainBreakdown: BreakdownRow[];
  /** Per region side by side rows, same gating as chainBreakdown. */
  regionBreakdown: BreakdownRow[];
  /** Chain x region matrix, populated only for benches that expose
   *  BOTH `dimensions.chain` and `dimensions.region`. When present, the
   *  renderer uses this nested structure as a single 2D table and
   *  drops the flat chainBreakdown + regionBreakdown so we don't stack
   *  three tables for the same data. */
  chainRegionMatrix: ChainRegionEntry[];
};

/** Dimension option shape used by Benchmark.dimensions.* */
type DimensionOption = { value: string; label: string };

/** Reduce a list of items to the most recent ISO timestamp.
 *  `pick(item)` returns the candidate ISO string (or null/undefined to skip).
 *  Returns null when no item provides a timestamp. Used for the "Last
 *  measured" badge in the page header. */
export function latestIso<T>(
  items: readonly T[],
  pick: (item: T) => string | null | undefined,
): string | null {
  return items.reduce<string | null>((acc, item) => {
    const ts = pick(item);
    if (!ts) return acc;
    if (!acc || new Date(ts) > new Date(acc)) return ts;
    return acc;
  }, null);
}

/** Format an ISO timestamp as a UTC display string (e.g.
 *  `Tue, 17 Jun 2026 14:23:00 UTC`). Returns null for missing input so
 *  the caller can skip the surrounding markup. */
export function fmtTs(iso?: string | null): string | null {
  if (!iso) return null;
  return new Date(iso).toUTCString().replace("GMT", "UTC");
}

/** Sort comparator that respects `higherIsBetter`. Returns:
 *    "a" if A leads, "b" if B leads, "tie" if both equal. */
export function decideWinner(
  aP50: number,
  bP50: number,
  higherIsBetter: boolean,
): "a" | "b" | "tie" {
  if (aP50 === bP50) return "tie";
  if (higherIsBetter) return aP50 > bP50 ? "a" : "b";
  return aP50 < bP50 ? "a" : "b";
}

export function bothMeasured(
  bench: Pick<Benchmark, "zeroIsAValue">,
  a: ProviderResult,
  b: ProviderResult,
): boolean {
  return hasMeasuredP50(a, bench.zeroIsAValue) && hasMeasuredP50(b, bench.zeroIsAValue);
}

/** Load the per-dimension breakdown for one shared bench against one
 *  axis. Resolves each dimension value to a filtered Benchmark via
 *  loadBenchmark, then picks both providers' results. Drops rows where
 *  either provider lacks live data so we never render "0 vs 0" panels. */
export async function loadBreakdown(
  benchSlug: string,
  axis: "chain" | "region",
  options: DimensionOption[],
  providerA: string,
  providerB: string,
  higherIsBetter: boolean,
  tier?: string,
): Promise<BreakdownRow[]> {
  const filtered = nonAllValues(options);
  if (filtered.length === 0) return [];
  const rows = await Promise.all(
    filtered.map(async (opt) => {
      const variant = await loadBenchmark(benchSlug, {
        [axis]: opt.value,
        ...(tier ? { tier } : {}),
      });
      if (!variant) return null;
      const aRes = variant.results.find((r) => r.slug === providerA);
      const bRes = variant.results.find((r) => r.slug === providerB);
      if (!aRes || !bRes) return null;
      if (!bothMeasured(variant, aRes, bRes)) return null;
      const winner = decideWinner(aRes.ms.p50, bRes.ms.p50, higherIsBetter);
      return {
        value: opt.value,
        label: opt.label,
        aP50: aRes.ms.p50,
        bP50: bRes.ms.p50,
        aWins: winner === "a",
        bWins: winner === "b",
      } satisfies BreakdownRow;
    }),
  );
  return rows.filter((r): r is BreakdownRow => r !== null);
}

/** Loads a chain x region matrix for one bench, scoped to the two
 *  providers. For each chain value (excluding "all"), we load the
 *  chain aggregate AND every region variant within that chain via the
 *  combined `{ chain, region }` filter. Rows where either provider has
 *  no live data are dropped at every level so the rendered table never
 *  surfaces "0 vs 0" cells. Returns [] when either dimension is empty.
 *
 *  Fan out shape: every chain aggregate AND every (chain, region) tuple
 *  is dispatched in the same tick via one flat Promise.all. The previous
 *  shape awaited each chain aggregate before kicking off its region
 *  children, which serialised one extra round trip per chain on top of
 *  the actual fan out. With three chains x three regions that was
 *  roughly 500 ms to 1 s of avoidable wall clock on a cold ad hoc pair.
 */
export async function loadChainRegionMatrix(
  benchSlug: string,
  chainOpts: DimensionOption[],
  regionOpts: DimensionOption[],
  providerA: string,
  providerB: string,
  higherIsBetter: boolean,
  tier?: string,
): Promise<ChainRegionEntry[]> {
  const chains = nonAllValues(chainOpts);
  const regions = nonAllValues(regionOpts);
  if (chains.length === 0 || regions.length === 0) return [];

  const scope = tier ? { tier } : {};
  const chainTasks = chains.map((c) =>
    loadBenchmark(benchSlug, { chain: c.value, ...scope }),
  );
  const regionTasks = chains.flatMap((c) =>
    regions.map((r) =>
      loadBenchmark(benchSlug, {
        chain: c.value,
        region: r.value,
        ...scope,
      }).then((variant) => ({ chain: c.value, region: r.value, variant })),
    ),
  );
  const [chainVariants, regionVariants] = await Promise.all([
    Promise.all(chainTasks),
    Promise.all(regionTasks),
  ]);

  // Group region results by chain. Insertion order matches `chains` then
  // `regions` because flatMap walks in that order and Promise.all
  // preserves index order, so the rendered table keeps its column order.
  const regionsByChain = new Map<string, typeof regionVariants>();
  for (const rv of regionVariants) {
    const list = regionsByChain.get(rv.chain) ?? [];
    list.push(rv);
    regionsByChain.set(rv.chain, list);
  }

  const entries: ChainRegionEntry[] = [];
  for (let i = 0; i < chains.length; i += 1) {
    const c = chains[i];
    const chainVariant = chainVariants[i];
    if (!chainVariant) continue;
    const aChain = chainVariant.results.find((r) => r.slug === providerA);
    const bChain = chainVariant.results.find((r) => r.slug === providerB);
    if (!aChain || !bChain) continue;
    if (!bothMeasured(chainVariant, aChain, bChain)) continue;
    const chainWinner = decideWinner(
      aChain.ms.p50,
      bChain.ms.p50,
      higherIsBetter,
    );

    const regionRows: BreakdownRow[] = [];
    for (const rv of regionsByChain.get(c.value) ?? []) {
      if (!rv.variant) continue;
      const aRes = rv.variant.results.find((x) => x.slug === providerA);
      const bRes = rv.variant.results.find((x) => x.slug === providerB);
      if (!aRes || !bRes) continue;
      if (!bothMeasured(rv.variant, aRes, bRes)) continue;
      const regionMeta = regions.find((r) => r.value === rv.region);
      if (!regionMeta) continue;
      const winner = decideWinner(aRes.ms.p50, bRes.ms.p50, higherIsBetter);
      regionRows.push({
        value: regionMeta.value,
        label: regionMeta.label,
        aP50: aRes.ms.p50,
        bP50: bRes.ms.p50,
        aWins: winner === "a",
        bWins: winner === "b",
      });
    }

    entries.push({
      value: c.value,
      label: c.label,
      aP50: aChain.ms.p50,
      bP50: bChain.ms.p50,
      aWins: chainWinner === "a",
      bWins: chainWinner === "b",
      regionRows,
    });
  }
  return entries;
}

/** Lightweight precheck: does this pair have at least one shared bench
 *  after applying the whitelist + exclude rules? Pure set arithmetic on
 *  the already-loaded provider appearances. No Prom calls, no KV
 *  lookup, no fan out.
 *
 *  Used by `generateMetadata` so the route can `notFound()` BEFORE
 *  Next.js streams the loading.tsx fallback. Without this, an
 *  unresolvable ad-hoc pair (two real providers that share zero benches,
 *  e.g. an RPC provider vs an oracle) ships HTTP 200 + the loading
 *  skeleton + `<title>Page not found</title>` because the
 *  `shared.length === 0` check inside the page body fires after the
 *  Suspense boundary has already streamed the shell. The result was
 *  Google indexing the skeleton with `robots: noindex` for the entire
 *  /compare ad-hoc surface.
 *
 *  Mirrors the candidate-slug computation inside `buildSharedBenches`
 *  so the two stay in lockstep. */
export function hasSharedBenches(
  pair: ComparePair,
  aAppearances: Awaited<ReturnType<typeof getProvider>>,
  bAppearances: Awaited<ReturnType<typeof getProvider>>,
): boolean {
  if (!aAppearances || !bAppearances) return false;
  return sharedBenchSlugs(pair, aAppearances.appearances, bAppearances.appearances).length > 0;
}

type AppearanceLike = { benchmark: { slug: string }; tier?: string };

/** Bench slugs both providers appear on, after the pair's whitelist and
 *  exclude rules, keeping only the benches where the two rows sit in the
 *  same access cohort: on a chain RPC page a public gateway and a keyed
 *  provider are measured on different endpoints and cadences and the
 *  page itself never ranks them together, so a compare page must not
 *  either. Single source for hasSharedBenches, buildSharedBenches and
 *  the compare page's own copies. */
export function sharedBenchSlugs(
  pair: ComparePair,
  aAppearances: readonly AppearanceLike[],
  bAppearances: readonly AppearanceLike[],
): string[] {
  const sameCohort = (s: string) => sharedCohortPair(aAppearances, bAppearances, s) !== null;
  const aSlugs = Array.from(new Set(aAppearances.map((x) => x.benchmark.slug)));
  const candidateSlugs = pair.benchmarks
    ? pair.benchmarks.filter(sameCohort)
    : aSlugs.filter(sameCohort);
  const excluded = new Set(pair.excludeBenchmarks ?? []);
  return candidateSlugs.filter((s) => !excluded.has(s));
}

/**
 * The two appearances of a shared bench that sit in the same access
 * cohort, the public (untiered) one first. A provider can appear twice
 * on one bench (Quicknode on arc-rpc: public row and keyed row); a map
 * keyed by bench slug kept whichever came last, so the public-vs-public
 * comparison was dropped and the two product pages disagreed about the
 * pair (release review 2026-09-24).
 */
export function sharedCohortPair<T extends AppearanceLike>(
  aAppearances: readonly T[],
  bAppearances: readonly T[],
  benchSlug: string,
): { a: T; b: T } | null {
  const as = aAppearances.filter((x) => x.benchmark.slug === benchSlug);
  const bs = bAppearances.filter((x) => x.benchmark.slug === benchSlug);
  const tiers = [null, ...new Set([...as, ...bs].map((x) => x.tier ?? null).filter((t) => t !== null))];
  for (const tier of tiers) {
    const a = as.find((x) => (x.tier ?? null) === tier);
    const b = bs.find((x) => (x.tier ?? null) === tier);
    if (a && b) return { a, b };
  }
  return null;
}

/** Resolves the intersection of two providers' bench appearances, then
 *  enriches each shared bench with aggregate + per chain + per region
 *  breakdowns. Honors the pair's `benchmarks` whitelist (when set) and
 *  `excludeBenchmarks` blacklist. */
export async function buildSharedBenches(
  pair: ComparePair,
  aAppearances: Awaited<ReturnType<typeof getProvider>>,
  bAppearances: Awaited<ReturnType<typeof getProvider>>,
): Promise<SharedBench[]> {
  if (!aAppearances || !bAppearances) return [];

  // Bench selection: the pair's whitelist when set, else the natural
  // intersection of both providers' appearances; minus the exclude
  // list; same access cohort only (see sharedBenchSlugs).
  const sharedSlugs = sharedBenchSlugs(pair, aAppearances.appearances, bAppearances.appearances);

  // KV cache lookup before the fan out. Hash mixes provider slugs, the
  // shared bench list and the deploy SHA so any drift (new bench, new
  // appearance, new deploy) auto invalidates. Returns null on any
  // failure path so the build below is always reachable.
  const inputsHash = computeInputsHash({
    providerA: aAppearances.slug,
    providerB: bAppearances.slug,
    benchSlugs: sharedSlugs,
  });
  const cached = await readPairCache<SharedBench>(pair.slug, inputsHash);
  if (cached) return cached;

  const built = await Promise.all(
    sharedSlugs.map(async (benchSlug) => {
      const pairEntries = sharedCohortPair(aAppearances.appearances, bAppearances.appearances, benchSlug);
      if (!pairEntries) return null;
      const { a: aEntry, b: bEntry } = pairEntries;
      // Both rows sit in the same cohort; a non-headline one (keyed RPC
      // providers) scopes every breakdown load to that tier.
      const tier = aEntry.tier;
      const fullBench = await loadBenchmark(benchSlug, tier ? { tier } : {});
      if (!fullBench) return null;

      const higherIsBetter = fullBench.higherIsBetter === true;
      const aPanel: Panel = {
        rank: aEntry.rank,
        p50: aEntry.result.ms.p50,
        p99: aEntry.result.ms.p99,
        sampleSize: aEntry.result.sampleSize,
      };
      const bPanel: Panel = {
        rank: bEntry.rank,
        p50: bEntry.result.ms.p50,
        p99: bEntry.result.ms.p99,
        sampleSize: bEntry.result.sampleSize,
      };
      const aggregateWinner = decideWinner(
        aPanel.p50,
        bPanel.p50,
        higherIsBetter,
      );

      const chainOpts = fullBench.dimensions?.chain ?? [];
      const regionOpts = fullBench.dimensions?.region ?? [];
      const hasBothDims =
        nonAllValues(chainOpts).length > 0 &&
        nonAllValues(regionOpts).length > 0;

      const [chainBreakdown, regionBreakdown, chainRegionMatrix] =
        await Promise.all([
          // When both dimensions exist the renderer uses the nested
          // matrix; skip the flat chain breakdown so we don't double
          // fetch.
          hasBothDims
            ? Promise.resolve<BreakdownRow[]>([])
            : loadBreakdown(
                benchSlug,
                "chain",
                chainOpts,
                aAppearances.slug,
                bAppearances.slug,
                higherIsBetter,
                tier,
              ),
          hasBothDims
            ? Promise.resolve<BreakdownRow[]>([])
            : loadBreakdown(
                benchSlug,
                "region",
                regionOpts,
                aAppearances.slug,
                bAppearances.slug,
                higherIsBetter,
                tier,
              ),
          hasBothDims
            ? loadChainRegionMatrix(
                benchSlug,
                chainOpts,
                regionOpts,
                aAppearances.slug,
                bAppearances.slug,
                higherIsBetter,
                tier,
              )
            : Promise.resolve<ChainRegionEntry[]>([]),
        ]);

      return {
        slug: fullBench.slug,
        title: fullBench.title,
        category: fullBench.category,
        unit: fullBench.unit,
        metric: fullBench.metric,
        higherIsBetter,
        lastRunAt: fullBench.lastRunAt,
        aResult: aPanel,
        bResult: bPanel,
        aggregateWinner,
        chainRegionMatrix,
        chainBreakdown,
        regionBreakdown,
      } satisfies SharedBench;
    }),
  );
  const result = built.filter((b): b is SharedBench => b !== null);
  // Write the freshly built result back to KV via `after()` so the
  // response isn't blocked. Subsequent visitors within the TTL window
  // skip the entire fan out above.
  writePairCache(pair.slug, inputsHash, result);
  return result;
}

/** Split a `<a>-vs-<b>` slug. Provider slugs can themselves contain
 *  hyphens (`helius-sender`, `phantom-perps`, etc.), so we split on the
 *  exact `-vs-` delimiter, not on `-`. Returns null when the delimiter
 *  is missing or either side is empty. */
export function parseAdHocSlug(
  slug: string,
): { a: string; b: string } | null {
  const idx = slug.indexOf("-vs-");
  if (idx <= 0) return null;
  const a = slug.slice(0, idx);
  const b = slug.slice(idx + "-vs-".length);
  if (!a || !b || a === b) return null;
  return { a, b };
}

/** If the URL slug is `<a>-vs-<b>` but not alphabetical, return the
 *  canonical form so the route layer can redirect. Keeps a single
 *  canonical URL per pair from Google's perspective and matches the
 *  selector's `canonicalPairSlug` output. Returns null when the slug is
 *  already canonical or not a valid pair shape. */
export function canonicalisationTarget(slug: string): string | null {
  const parsed = parseAdHocSlug(slug);
  if (!parsed) return null;
  const [first, second] = [parsed.a, parsed.b].sort();
  const canonical = `${first}-vs-${second}`;
  return canonical === slug ? null : canonical;
}

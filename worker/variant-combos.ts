import { defaultTier, filterSig } from "@/lib/materialize/load";
import type { BenchmarkFilters } from "@/lib/materialize/load";
import { DEV_ONLY_PROVIDERS, stagingSig, withoutDevOnlyProviders } from "@/lib/removed-benches";
import type { FeesView, Spec } from "@/lib/spec-schema";

export type ViewJob = { spec: Spec; filters: BenchmarkFilters; sig: string };

type SweepPlan = {
  publicSpecs: Spec[];
  publicBoards: ViewJob[];
  publicSlices: ViewJob[];
  stagingBoards: ViewJob[];
  stagingSlices: ViewJob[];
};

export function planSweep(specs: Spec[]): SweepPlan {
  const publicSpecs = specs.map(withoutDevOnlyProviders);
  const devOnly = specs.filter((spec) => DEV_ONLY_PROVIDERS.has(spec.slug));
  const shown = (spec: Spec, filters: BenchmarkFilters): ViewJob => ({ spec, filters, sig: filterSig(filters) });
  const staged = (spec: Spec, filters: BenchmarkFilters): ViewJob => ({
    spec,
    filters,
    sig: stagingSig(filterSig(filters)),
  });
  return {
    publicSpecs,
    publicBoards: publicSpecs.map((spec) => shown(spec, {})),
    publicSlices: publicSpecs.flatMap((spec) => variantCombos(spec).map((filters) => shown(spec, filters))),
    stagingBoards: devOnly.map((spec) => staged(spec, {})),
    stagingSlices: devOnly.flatMap((spec) => variantCombos(spec).map((filters) => staged(spec, filters))),
  };
}

/**
 * Every dimension combination the worker builds a variant for.
 *
 * Pure, and in its own module on purpose: the app never builds a filtered
 * view on demand (loadBenchmarkFiltered reads the worker's blob, then
 * Redis, then gives up and the variant route falls back to the aggregate),
 * so a dimension missing here is not a missing tab, it is a tab showing
 * unfiltered numbers under a filtered label. That deserves a test, and a
 * test should not have to boot the worker to get at it.
 */
export function variantCombos(spec: Spec): BenchmarkFilters[] {
  const dims = spec.dimensions ?? {};
  const chains = (dims.chain ?? []).map((d) => d.value).filter((v) => v !== "all");
  const regions = (dims.region ?? []).map((d) => d.value).filter((v) => v !== "all");
  const kinds = (dims.kind ?? []).map((d) => d.value).filter((v) => v !== "all");
  const venues = (dims.venue ?? []).map((d) => d.value).filter((v) => v !== "all");
  const amounts = (dims.amount_usd ?? []).map((d) => d.value);
  // Trade-size buckets, crossed with the rest: a reader who picks Solana and
  // "Under $25" needs that exact combination to exist, or the page falls back
  // to the aggregate and labels it as the slice.
  const buckets = (dims.bucket ?? []).map((d) => d.value).filter((v) => v !== "all");
  // Access tiers: the headline tier IS the aggregate (sig "" is built
  // with it pinned), so only the other cohorts get their own variants,
  // crossed with every label dimension like any other filter.
  const headlineTier = defaultTier(spec);
  const tiers = (dims.tier ?? []).map((d) => d.value).filter((v) => v !== headlineTier);
  const feesViews: FeesView[] = spec.fees_removed ? ["removed"] : [];
  const opt = <T,>(xs: T[]): (T | undefined)[] => (xs.length ? [undefined, ...xs] : [undefined]);
  const combos: BenchmarkFilters[] = [];
  for (const chain of opt(chains)) {
    for (const region of opt(regions)) {
      for (const kind of opt(kinds)) {
        for (const venue of opt(venues)) {
          for (const amount_usd of opt(amounts)) {
            for (const bucket of opt(buckets)) {
              for (const tier of opt(tiers)) {
                for (const fees of opt(feesViews)) {
                  if (!chain && !region && !kind && !venue && !amount_usd && !bucket && !tier && !fees) continue; // the aggregate is tier A
                  combos.push({
                    ...(chain ? { chain } : {}),
                    ...(region ? { region } : {}),
                    ...(kind ? { kind } : {}),
                    ...(venue ? { venue } : {}),
                    ...(amount_usd ? { amount_usd } : {}),
                    ...(bucket ? { bucket } : {}),
                    ...(tier ? { tier } : {}),
                    ...(fees ? { fees } : {}),
                  });
                }
              }
            }
          }
        }
      }
    }
  }
  return combos;
}

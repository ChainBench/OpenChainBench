import { isRegion } from "@/lib/brand";
import { canonicalize } from "@/lib/providers";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

const TOP_RESULTS = 5;

type AnswerTopResult = { result: ProviderResult; productSlug: string };

export function answerTopResults(
  bench: Pick<Benchmark, "results" | "higherIsBetter" | "zeroIsAValue">,
  productSlugs: readonly string[],
): AnswerTopResult[] {
  const servedProducts = new Set(productSlugs.map((slug) => slug.toLowerCase()));
  return bench.results
    .filter((r) => !isRegion(r.slug))
    .filter(
      (r) =>
        r.ms.p50 !== 0 ||
        r.ms.p99 !== 0 ||
        (bench.zeroIsAValue === true && r.availability !== "unavailable"),
    )
    .map((result) => ({ result, productSlug: canonicalize(result.slug).slug }))
    .filter(({ productSlug }) => servedProducts.has(productSlug))
    .sort((a, b) =>
      bench.higherIsBetter
        ? b.result.ms.p50 - a.result.ms.p50
        : a.result.ms.p50 - b.result.ms.p50,
    )
    .slice(0, TOP_RESULTS);
}

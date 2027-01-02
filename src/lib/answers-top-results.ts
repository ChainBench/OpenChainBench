import { isRegion } from "@/lib/brand";
import { servedProductSlug } from "@/lib/served-products";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

const TOP_RESULTS = 5;

type AnswerTopResult = { result: ProviderResult; productSlug: string };

export function answerTopResults(
  bench: Pick<Benchmark, "results" | "higherIsBetter" | "zeroIsAValue">,
  productSlugs: readonly string[],
): AnswerTopResult[] {
  return bench.results
    .filter((r) => !isRegion(r.slug))
    .filter(
      (r) =>
        r.ms.p50 !== 0 ||
        r.ms.p99 !== 0 ||
        (bench.zeroIsAValue === true && r.availability !== "unavailable"),
    )
    .map((result) => ({ result, productSlug: servedProductSlug(result.slug, productSlugs) }))
    .filter((r): r is AnswerTopResult => r.productSlug !== null)
    .sort((a, b) =>
      bench.higherIsBetter
        ? b.result.ms.p50 - a.result.ms.p50
        : a.result.ms.p50 - b.result.ms.p50,
    )
    .slice(0, TOP_RESULTS);
}

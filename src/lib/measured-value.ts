import type { Benchmark, ProviderResult } from "@/types/benchmark";

type Reading = Pick<ProviderResult, "ms" | "availability"> &
  Partial<Pick<ProviderResult, "successRate">>;

export function hasMeasuredP50(r: Reading, zeroIsAValue?: boolean): boolean {
  if (r.ms.p50 > 0) return true;
  return (
    zeroIsAValue === true &&
    r.ms.p50 === 0 &&
    r.availability !== "unavailable" &&
    (r.successRate ?? 1) > 0
  );
}

export function badgeRows({
  results,
  higherIsBetter,
  zeroIsAValue,
}: Pick<Benchmark, "results" | "higherIsBetter" | "zeroIsAValue">): ProviderResult[] {
  return results
    .filter((r) => r.ms.p50 > 0 || (!r.unrankedLabel && hasMeasuredP50(r, zeroIsAValue)))
    .sort((a, b) => (higherIsBetter ? b.ms.p50 - a.ms.p50 : a.ms.p50 - b.ms.p50));
}

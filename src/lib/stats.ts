import type { ProviderResult } from "@/types/benchmark";

export function rankedRows<T extends ProviderResult>(results: T[]): T[] {
  const ranked = results.filter((r) => !r.unrankedLabel);
  return ranked.length > 0 ? ranked : results;
}

/**
 * Field-level summary stats for a benchmark's provider list.
 * Pure function - used by the bench detail page and the alternative
 * landing pages, which both render the same summary strip above the
 * chart.
 */
export function computeFieldStats(
  results: ProviderResult[],
  /** When true, a row of zeros is a real answer (a free tier) and is
   *  kept in the aggregates instead of read as a missing value. */
  zeroIsAValue = false,
): {
  fieldMin: number;
  fieldMedian: number;
  fieldMax: number;
  tailFrom: number;
  tailTo: number;
  tailSpread: number;
  fieldCount: number;
} {
  // Drop "currently unavailable" providers from every aggregate. Their
  // placeholder values are 0 and would otherwise drag the Best stat to
  // 0 ms, the Spread tailMin to 0 (which kills the ratio), and the
  // Median toward the lower half of the field.
  // Also drop all-zero rows: the load path promotes a provider with
  // companion-panel data but no headline value to "live" with p50=0
  // (a token-less venue on a valuation bench), and the ledger already
  // prunes such rows, so the strip must not report Best = 0 for a
  // provider the table does not rank. Signed benches keep negative
  // rows because the check is "not all zero", not "> 0".
  // `zeroIsAValue` says a zero CAN be an answer; it does not say every zero
  // is one. Bench 282 sets it so a genuinely free plan survives, and that
  // turned the all-zero guard off for rows that were never measured:
  // Blockdaemon publishes no paid price at all, the load path promoted it to
  // "live" on the strength of its companion panels, and the strip printed
  // Best "$0" above a ledger whose real leader is BlockPI at $29.50. The
  // spread died with it, because tailMin became 0.
  //
  // So the test is whether the row was READ, not whether it came out zero.
  // A measured zero keeps its success rate and stays; an unmeasured one has
  // none and goes, exactly as the ranked surfaces already treat it.
  const hasReading = (r: ProviderResult) =>
    typeof r.successRate === "number" ? r.successRate > 0 : true;
  const live = rankedRows(
    results.filter(
      (r) =>
        r.availability !== "unavailable" &&
        (r.ms.p50 !== 0 || r.ms.p90 !== 0 || r.ms.p99 !== 0
          ? true
          : zeroIsAValue && hasReading(r)),
    ),
  );
  const p50s = live.map((r) => r.ms.p50);
  const p99s = live.map((r) => r.ms.p99);

  const fieldMin = p50s.length ? Math.min(...p50s) : 0;
  const fieldMax = p50s.length ? Math.max(...p50s) : 0;
  const fieldMedian = p50s.length
    ? [...p50s].sort((a, b) => a - b)[Math.floor(p50s.length / 2)]
    : 0;

  const tailMin = p99s.length ? Math.min(...p99s) : 0;
  const tailMax = p99s.length ? Math.max(...p99s) : 0;
  const allLosses = tailMax < 0;
  const tailFrom = allLosses ? tailMax : tailMin;
  const tailTo = allLosses ? tailMin : tailMax;
  const tailSpread = tailFrom !== 0 && Math.sign(tailFrom) === Math.sign(tailTo) ? tailTo / tailFrom : 0;

  return { fieldMin, fieldMedian, fieldMax, tailFrom, tailTo, tailSpread, fieldCount: live.length };
}

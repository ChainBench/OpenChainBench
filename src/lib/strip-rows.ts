import type { ProviderResult } from "@/types/benchmark";

/**
 * Whether a ranked row can lead or trail the Leader / Range strip.
 * Zero is a real reading on a flow metric (a bench with negatives) and on a
 * bench that declares `zero_is_a_value`; elsewhere a zero is a missing reading.
 * An unavailable row never leads, whatever its value.
 */
export function isStripRow(
  r: Pick<ProviderResult, "ms" | "availability">,
  { hasNegative, zeroIsAValue }: { hasNegative: boolean; zeroIsAValue?: boolean },
): boolean {
  if (hasNegative) return Number.isFinite(r.ms.p50);
  if (r.ms.p50 > 0) return true;
  return zeroIsAValue === true && r.ms.p50 === 0 && r.availability !== "unavailable";
}

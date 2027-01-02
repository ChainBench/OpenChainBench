import { describe, expect, test } from "bun:test";
import { isStripRow } from "./strip-rows";
import type { ProviderResult } from "@/types/benchmark";

const row = (p50: number, availability?: ProviderResult["availability"]) =>
  ({ ms: { p50, p90: p50, p99: p50, mean: p50 }, availability }) as Pick<ProviderResult, "ms" | "availability">;

describe("isStripRow", () => {
  test("a live zero leads a lower-is-better usd bench that declares zero_is_a_value", () => {
    expect(isStripRow(row(0, "live"), { hasNegative: false, zeroIsAValue: true })).toBe(true);
  });

  test("a zero is still a missing reading on a bench without the flag", () => {
    expect(isStripRow(row(0, "live"), { hasNegative: false })).toBe(false);
  });

  test("an unavailable zero never leads, even with the flag", () => {
    expect(isStripRow(row(0, "unavailable"), { hasNegative: false, zeroIsAValue: true })).toBe(false);
  });

  test("positive rows and flow-metric rows are unchanged", () => {
    expect(isStripRow(row(0.002), { hasNegative: false })).toBe(true);
    expect(isStripRow(row(-5), { hasNegative: true })).toBe(true);
    expect(isStripRow(row(0), { hasNegative: true })).toBe(true);
  });
});

import { describe, expect, test } from "bun:test";
import { badgeRows, hasMeasuredP50 } from "./measured-value";
import { buildBenchVariableMeasured } from "./dataset-jsonld";
import { isLiveAppearance } from "./related-providers";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import type { ProviderAppearance } from "@/lib/providers";

const zero = { ...perpFeesRow("nano", undefined, 0), availability: "live" as const };

describe("a zero p50", () => {
  test.each([
    ["counts where the bench takes 0 as a value", zero, true, true],
    ["is a missing reading elsewhere", zero, undefined, false],
    ["is missing on an unavailable row", { ...zero, availability: "unavailable" as const }, true, false],
    ["is missing when every sample failed", { ...zero, successRate: 0 }, true, false],
  ])("%s", (_, row, zeroIsAValue, expected) => {
    expect(hasMeasuredP50(row, zeroIsAValue)).toBe(expected);
  });

  test("leads the badge ranking of a lower-is-better bench", () => {
    const bench = perpFeesBoard({
      zeroIsAValue: true,
      results: [
        perpFeesRow("solana", undefined, 0.0003),
        zero,
        { ...zero, slug: "listed", unrankedLabel: "Listed" },
      ],
    });

    expect(badgeRows(bench).map((r) => r.slug)).toEqual(["nano", "solana"]);
    expect(badgeRows({ ...bench, zeroIsAValue: undefined }).map((r) => r.slug)).toEqual(["solana"]);
  });

  test("keeps a compare link alive only where 0 is a value", () => {
    const result = { ...zero, ms: { ...zero.ms, mean: 0 } };
    const appearance = { result, zeroIsAValue: true } as ProviderAppearance;

    expect(isLiveAppearance(appearance)).toBe(true);
    expect(isLiveAppearance({ ...appearance, zeroIsAValue: undefined })).toBe(false);
  });

  test("is published as the leader's figure in the dataset markup", () => {
    const measured = buildBenchVariableMeasured({
      metric: "Fee",
      unit: "usd",
      leader: { name: "Nano", p50: 0, p90: 0, p99: 0 },
    });

    expect(measured).toContainEqual(expect.objectContaining({ name: "Fee p50", value: 0 }));
  });
});

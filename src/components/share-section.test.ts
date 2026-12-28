import { describe, expect, test } from "bun:test";
import { cardProviders } from "@/components/share-section";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import type { Benchmark } from "@/types/benchmark";

const results = [
  perpFeesRow("noisy", "dex", 29),
  { ...perpFeesRow("clean", "dex", 0), availability: "live" as const },
  {
    ...perpFeesRow("silent", "dex", 0),
    availability: "unavailable" as const,
    successRate: 0,
  },
];

const order = (over: Partial<Benchmark>) =>
  cardProviders(perpFeesBoard({ results, ...over }), "all").map((p) => p.slug);

describe("providers offered by the share dialog", () => {
  test("a measured zero comes first when the bench counts zero as a value", () => {
    expect(order({ zeroIsAValue: true })).toEqual(["clean", "noisy", "silent"]);
  });

  test("a zero comes last otherwise", () => {
    expect(order({})[0]).toBe("noisy");
  });
});

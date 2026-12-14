import { afterAll, describe, expect, mock, test } from "bun:test";
import * as aggregateBlob from "@/lib/aggregate-blob";
import * as benchBlob from "@/lib/bench-blob";
import { MINI_CHART_POINTS } from "@/lib/downsample";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const realAggregateBlob = { ...aggregateBlob };
const realBenchBlob = { ...benchBlob };
const POINTS_24H = 73;

const board = perpFeesBoard({
  results: [perpFeesRow("hyperliquid", "dex"), perpFeesRow("binance", "cex")],
  extras: {
    series24h: {
      hyperliquid: Array.from({ length: POINTS_24H }, (_, i) => i),
      binance: Array.from({ length: POINTS_24H }, (_, i) => i * 2),
    },
    regions: {},
  },
});
const hub = [
  board,
  ...Array.from({ length: 40 }, (_, i) => perpFeesBoard({ slug: `other-${i}` })),
].map(realAggregateBlob.slimForBlobAggregate);

let storesDown = true;
mock.module("next/cache", () => ({ unstable_cache: <T,>(fn: T) => fn }));
mock.module("@/lib/bench-blob", () => ({
  ...realBenchBlob,
  loadBenchViewFromBlob: (...args: Parameters<typeof benchBlob.loadBenchViewFromBlob>) =>
    storesDown ? Promise.resolve(null) : realBenchBlob.loadBenchViewFromBlob(...args),
}));
mock.module("@/lib/aggregate-blob", () => ({
  ...realAggregateBlob,
  loadAggregateFromBlob: () =>
    storesDown ? Promise.resolve(hub) : realAggregateBlob.loadAggregateFromBlob(),
}));
afterAll(() => {
  storesDown = false;
});

const FRESH_SPEC = "@/lib/spec?fallback";
const { loadAllBenchmarksSafe, loadBenchmark }: typeof import("@/lib/spec") = await import(
  FRESH_SPEC
);

describe("bench read falling back to the hub aggregate", () => {
  test("keeps the results and drops the sparkline-sized 24h series", async () => {
    const bench = await loadBenchmark("perp-fees");
    expect(bench?.results.map((r) => r.slug)).toEqual(["hyperliquid", "binance"]);
    expect(bench?.extras.series24h).toEqual({});
  });

  test("hub cards still get their series", async () => {
    const all = await loadAllBenchmarksSafe();
    expect(all.find((b) => b.slug === "perp-fees")?.extras.series24h.hyperliquid).toHaveLength(
      MINI_CHART_POINTS,
    );
  });
});

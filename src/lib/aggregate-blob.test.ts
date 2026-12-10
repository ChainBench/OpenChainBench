import { describe, expect, test } from "bun:test";
import { toBenchmarkCardData } from "@/data/benchmarks";
import { slimForBlobAggregate } from "@/lib/aggregate-blob";
import { MINI_CHART_POINTS } from "@/lib/downsample";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

const POINTS_24H = 288;

function r(slug: string, p50: number): ProviderResult {
  return {
    slug,
    name: slug,
    ms: { p50, p90: p50, p99: p50, mean: p50 },
    successRate: 100,
    availability: "live",
    formula: `${slug} p50 over the window`,
    query: `histogram_quantile(0.5, rate(rpc_latency_bucket{provider="${slug}"}[5m]))`,
  };
}

function series(base: number): (number | null)[] {
  return Array.from({ length: POINTS_24H }, (_, i) => (i % 7 === 0 ? null : base + (i % 13)));
}

function bench(): Benchmark {
  return {
    slug: "ethereum-rpc",
    number: "002",
    title: "Ethereum RPC endpoints",
    subtitle: "",
    lastRunAt: "2026-12-10T00:00:00.000Z",
    status: "live",
    editorialStatus: "live",
    sampleSize: 733_864,
    abstract: "",
    metric: "Call latency",
    unit: "ms",
    higherIsBetter: false,
    category: "RPCs",
    results: [r("drpc", 22), r("publicnode", 30), r("llamarpc", 41)],
    findings: [],
    methodology: [],
    source: "",
    extras: {
      series24h: { drpc: series(20), publicnode: series(28), llamarpc: series(40) },
      regions: {},
    },
  } as Benchmark;
}

describe("slimForBlobAggregate", () => {
  test("hub card data is the same from the slimmed bench", () => {
    const full = bench();
    expect(toBenchmarkCardData(slimForBlobAggregate(full))).toEqual(toBenchmarkCardData(full));
  });

  test("keeps sparkline-sized series and drops PromQL and formulas", () => {
    const slim = slimForBlobAggregate(bench());
    for (const values of Object.values(slim.extras.series24h)) {
      expect(values.length).toBeLessThanOrEqual(MINI_CHART_POINTS);
    }
    for (const result of slim.results) {
      expect(result.query).toBeUndefined();
      expect(result.formula).toBeUndefined();
    }
  });
});

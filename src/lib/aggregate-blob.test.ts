import { describe, expect, test } from "bun:test";
import { toBenchmarkCardData } from "@/data/benchmarks";
import { slimForBlobAggregate, slimForStrictAggregate } from "@/lib/aggregate-blob";
import { headlineSentence, rankedCandidates } from "@/lib/citation";
import { compactRow } from "@/lib/mcp-tools";
import { MINI_CHART_POINTS } from "@/lib/downsample";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

const POINTS_24H = 73;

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

  test("keeps every provider on the same time grid through an outage", () => {
    const full = bench();
    const outage = series(28).map((v, i) => (i < POINTS_24H / 2 ? null : v));
    full.extras.series24h = { ...full.extras.series24h, publicnode: outage };
    const slim = slimForBlobAggregate(full).extras.series24h;
    expect(slim.drpc).toHaveLength(MINI_CHART_POINTS);
    expect(slim.publicnode).toHaveLength(MINI_CHART_POINTS);
    expect(slim.publicnode.slice(0, MINI_CHART_POINTS / 2).every((v) => v === null)).toBe(true);
    expect(slim.publicnode.slice(MINI_CHART_POINTS / 2).every((v) => typeof v === "number")).toBe(true);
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

describe("slimForStrictAggregate", () => {
  test("a machine-readable row is the same without the time series", () => {
    const full = bench();
    const slim = slimForStrictAggregate(full);
    expect(slim.extras.series24h).toEqual({});
    expect(compactRow(slim, "https://example.com")).toEqual(compactRow(full, "https://example.com"));
    expect(rankedCandidates(slim).map((x) => x.slug)).toEqual(["drpc", "publicnode", "llamarpc"]);
    expect(headlineSentence(slim)).toBe(headlineSentence(full));
  });

  test("keeps the per-chain pages submitted to search engines", () => {
    const perChainExplainer = [{ slug: "base", h2: "Base", body: "Base endpoints" }];
    expect(slimForStrictAggregate({ ...bench(), perChainExplainer }).perChainExplainer).toEqual(perChainExplainer);
  });
});

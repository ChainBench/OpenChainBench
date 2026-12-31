import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { currentProvidersWire, fromProvidersWire, loadBenchViewFromBlob, slimProvidersWire, toProvidersWire } from "./bench-blob";
import type { ProviderProfile } from "./providers";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import type { Benchmark } from "@/types/benchmark";
import { isolateEnv } from "@/test/env";

const bench = (slug: string) =>
  ({ slug, title: slug, subtitle: "", category: "RPCs", metric: "p50", unit: "ms", higherIsBetter: false, status: "live", lastRunAt: "x", hasDistribution: true }) as ProviderProfile["appearances"][number]["benchmark"];
const result = { slug: "a", name: "A", ms: { p50: 1, p90: 1, p99: 1, mean: 1 }, successRate: 100 } as ProviderProfile["appearances"][number]["result"];

describe("providers wire format", () => {
  test("round-trips and de-duplicates bench descriptors", () => {
    const profiles: ProviderProfile[] = [
      { slug: "a", name: "A", wins: 1, categories: ["RPCs"], appearances: [
        { benchmark: bench("x"), result, rank: 1, totalRanked: 3 },
        { benchmark: bench("y"), result, rank: 2, totalRanked: 3, zeroIsAValue: true },
      ] },
      { slug: "b", name: "B", wins: 0, categories: ["RPCs"], appearances: [
        { benchmark: bench("x"), result, rank: 2, totalRanked: 3 },
      ] },
    ];
    const wire = toProvidersWire(profiles, 123);
    expect(wire.v).toBe(2);
    expect(Object.keys(wire.benches).sort()).toEqual(["x", "y"]);
    expect(wire.providers[0].appearances[0]).toEqual({ b: "x", result, rank: 1, totalRanked: 3 });
    expect(fromProvidersWire(wire)).toEqual(profiles);
  });

  test("the cached index loses only the PromQL of each result", () => {
    const withQuery = { ...result, formula: "median over 24h", query: "histogram_quantile(0.5, x)" };
    const profile = (r: typeof result): ProviderProfile => ({
      slug: "a", name: "A", wins: 1, categories: ["RPCs"],
      appearances: [{ benchmark: bench("x"), result: r, rank: 1, totalRanked: 3 }],
    });
    const cached = JSON.parse(JSON.stringify(slimProvidersWire(toProvidersWire([profile(withQuery)], 0))));
    expect(fromProvidersWire(cached)).toEqual([profile({ ...result, formula: "median over 24h" })]);
  });

  test("an index over six hours old is refused", () => {
    const builtAt = Date.parse("2026-12-10T00:00:00Z");
    const wire = toProvidersWire([], builtAt);
    const sixHours = 6 * 3_600_000;
    expect(currentProvidersWire(wire, builtAt + sixHours)).toBe(wire);
    expect(() => currentProvidersWire(wire, builtAt + sixHours + 1)).toThrow("providers.json");
  });

  test("drops an appearance whose bench descriptor is missing instead of throwing", () => {
    const wire = { v: 2 as const, builtAt: 0, benches: {}, providers: [{ slug: "a", name: "A", wins: 0, categories: [], appearances: [{ b: "ghost", result, rank: 1, totalRanked: 1 }] }] };
    expect(fromProvidersWire(wire)[0].appearances).toEqual([]);
  });
});

describe("loadBenchViewFromBlob outside production", () => {
  const STAGED = "evm-quote-latency";
  const publicBoard = perpFeesBoard({ slug: STAGED, results: [perpFeesRow("kyberswap")] });
  const stagingBoard = perpFeesBoard({
    slug: STAGED,
    results: [perpFeesRow("lcx"), perpFeesRow("kyberswap")],
  });
  const blobs = new Map<string, unknown>();
  const variant = (sig: string, b: Benchmark) =>
    blobs.set(`/variants/${STAGED}/${encodeURIComponent(sig)}.json`, { v: 1, builtAt: 1, slug: STAGED, sig, bench: b });
  const rows = (b: Benchmark | null) => b?.results.map((r) => r.slug);
  let server: ReturnType<typeof Bun.serve>;

  isolateEnv(["AGGREGATE_BLOB_BASE_URL"]);

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      fetch: (req) => {
        const body = blobs.get(new URL(req.url).pathname);
        return body ? Response.json(body) : new Response("not found", { status: 404 });
      },
    });
  });

  beforeEach(() => {
    process.env.AGGREGATE_BLOB_BASE_URL = `http://127.0.0.1:${server.port}`;
    blobs.clear();
    blobs.set(`/benches/${STAGED}.json`, { v: 1, builtAt: 1, slug: STAGED, bench: publicBoard });
    variant("staging", stagingBoard);
  });

  afterAll(() => server.stop(true));

  test("the board reads the staging blob", async () => {
    expect(rows(await loadBenchViewFromBlob(STAGED, ""))).toEqual(["lcx", "kyberswap"]);
  });

  test("the board falls back to the public blob", async () => {
    blobs.delete(`/variants/${STAGED}/staging.json`);
    expect(rows(await loadBenchViewFromBlob(STAGED, ""))).toEqual(["kyberswap"]);
  });
});

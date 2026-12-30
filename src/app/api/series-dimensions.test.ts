import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import { isolateEnv } from "@/test/env";
import { callSeries, mockSeriesSources } from "@/test/series-route";

const SLUG = "perp-high-leverage-ev";

const board = perpFeesBoard({
  slug: SLUG,
  unit: "pct",
  results: [{ ...perpFeesRow("papertrade", undefined, -22), availability: "live" }],
  extras: { regions: {}, series24h: { papertrade: [-22, -21] } },
  dimensions: {
    kind: [
      { value: "BTC", label: "BTC" },
      { value: "ETH", label: "ETH" },
    ],
    bucket: [
      { value: "all", label: "Each at its max" },
      { value: "1000x-tp010", label: "1000x, TP 0.1%" },
    ],
  },
});

const blobSigs: string[] = [];
const promQueries: string[] = [];

isolateEnv(["PROMETHEUS_URL"]);

beforeEach(() => {
  blobSigs.length = 0;
  promQueries.length = 0;
  process.env.PROMETHEUS_URL = "http://localhost:9090";
  mockSeriesSources(
    () => board,
    (sig) => {
      blobSigs.push(sig);
      return { bench: { ...board, extras: { series24h: {}, regions: {}, series7d: { papertrade: [-22, -21] }, series30d: { papertrade: [-22, -21] } } } };
    },
  );
  spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL) => {
    promQueries.push(new URL(String(input)).searchParams.get("query") ?? "");
    const now = Math.floor(Date.now() / 1000);
    const data = { resultType: "matrix", result: [{ metric: {}, values: [[now, "-22"]] }] };
    return new Response(JSON.stringify({ status: "success", data }));
  }) as unknown as typeof fetch);
});

afterEach(() => {
  mock.restore();
});

const series = (query: string) => callSeries(SLUG, query);

describe("series beyond 24h follow the market and the bucket", () => {
  test("7d reads the stored view of the selected market and bucket", async () => {
    const res = await series("range=7d&raw=1&kind=eth&bucket=1000x-tp010");

    expect(res.status).toBe(200);
    expect(blobSigs).toEqual(["bucket=1000x-tp010&kind=ETH"]);
  });

  test.each(["90d", "1y"])("%s queries the selected market and bucket", async (range) => {
    const res = await series(`range=${range}&raw=1&kind=eth&bucket=1000x-tp010`);

    expect(res.status).toBe(200);
    expect(promQueries.length).toBeGreaterThan(0);
    for (const q of promQueries) {
      expect(q).toContain('kind="ETH"');
      expect(q).toContain('bucket="1000x-tp010"');
      expect(q).not.toContain('bucket="all"');
    }
  });

  test("90d without a selection queries the spec's default market", async () => {
    await series("range=90d&raw=1");

    expect(promQueries.length).toBeGreaterThan(0);
    for (const q of promQueries) {
      expect(q).toContain('kind="BTC"');
      expect(q).toContain('bucket="all"');
    }
  });

  test("an undeclared bucket is refused", async () => {
    expect((await series("range=7d&raw=1&bucket=2000x")).status).toBe(400);
  });

  test("an undeclared panel is refused before any read", async () => {
    const res = await series("range=90d&raw=1&panel=nope");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "unknown_panel", panel: "nope" });
    expect(promQueries).toEqual([]);
  });
});

describe("a size panel beyond 24h", () => {
  beforeEach(() => {
    const perpFees = perpFeesBoard({
      results: [perpFeesRow("lighter", undefined, 3)],
      dimensions: { chain: [{ value: "ETH", label: "ETH" }, { value: "SOL", label: "SOL" }] },
    });
    mockSeriesSources(() => perpFees, () => null);
  });

  test.each([
    ["7d", "", "ETH"],
    ["7d", "&chain=sol", "SOL"],
    ["90d", "", "ETH"],
    ["1y", "", "ETH"],
    ["90d", "&chain=sol", "SOL"],
  ])("%s%s charts the raw gauge on %s", async (range, selection, chain) => {
    const res = await callSeries("perp-fees", `range=${range}&raw=1&panel=all_in_1m${selection}`);

    expect(res.status).toBe(200);
    expect(promQueries).toContain(
      `avg(perp_fees_all_in_bps_tier{venue="lighter",notional="1000000",chain="${chain}"})`,
    );
    expect(promQueries.filter((q) => !q.includes(`chain="${chain}"`))).toEqual([]);
  });
});

describe("series edge cache", () => {
  test.each([
    ["24h", "public, s-maxage=300, stale-while-revalidate=900"],
    ["7d", "public, s-maxage=300, stale-while-revalidate=900"],
    ["30d", "public, s-maxage=300, stale-while-revalidate=900"],
    ["90d", "public, s-maxage=3600, stale-while-revalidate=21600"],
    ["1y", "public, s-maxage=3600, stale-while-revalidate=21600"],
  ])("%s is served with %s", async (r, cacheControl) => {
    const res = await series(`range=${r}&raw=1`);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe(cacheControl);
  });
});

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as benchmarks from "@/data/benchmarks";
import * as benchBlob from "@/lib/bench-blob";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import { isolateEnv } from "@/test/env";

const SLUG = "perp-high-leverage-ev";
const realBenchmarks = { ...benchmarks };
const realBenchBlob = { ...benchBlob };

const board = perpFeesBoard({
  slug: SLUG,
  unit: "pct",
  results: [{ ...perpFeesRow("papertrade", undefined, -22), availability: "live" }],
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
  mock.module("@/data/benchmarks", () => ({
    ...realBenchmarks,
    getBenchmark: async () => board,
  }));
  mock.module("next/cache", () => ({
    unstable_cache: <T,>(fn: T) => fn,
  }));
  mock.module("@/lib/bench-blob", () => ({
    ...realBenchBlob,
    loadSnapshotViewFromBlob: async (_slug: string, sig: string) => {
      blobSigs.push(sig);
      return { bench: { ...board, extras: { series24h: {}, regions: {}, series7d: { papertrade: [-22, -21] } } } };
    },
  }));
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

async function series(query: string): Promise<Response> {
  const mod = await import("./series/[slug]/route");
  const req = new Request(`https://example.test/api/series/${SLUG}?${query}`);
  return mod.GET(req as unknown as Parameters<typeof mod.GET>[0], {
    params: Promise.resolve({ slug: SLUG }),
  });
}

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
});

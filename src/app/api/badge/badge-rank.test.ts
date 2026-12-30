import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import * as benchmarks from "@/data/benchmarks";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const realBenchmarks = { ...benchmarks };

const incidents = perpFeesBoard({
  slug: "rpc-reliability",
  unit: "count",
  zeroIsAValue: true,
  results: [
    perpFeesRow("publicnode", undefined, 0),
    perpFeesRow("flashbots", undefined, 0),
    perpFeesRow("drpc", undefined, 4),
    { ...perpFeesRow("ankr", undefined, 0), availability: "unavailable" },
  ],
});

beforeEach(() => {
  mock.module("@/data/benchmarks", () => ({ ...realBenchmarks, getBenchmark: async () => incidents }));
});

afterEach(() => {
  mock.module("@/data/benchmarks", () => realBenchmarks);
});

async function badge(provider: string): Promise<string> {
  const { GET } = await import("@/app/api/badge/[slug]/[provider]/route");
  const req = new Request(`https://example.test/api/badge/rpc-reliability/${provider}`);
  const res = await GET(req as unknown as Parameters<typeof GET>[0], {
    params: Promise.resolve({ slug: "rpc-reliability", provider }),
  });
  return res.text();
}

describe("badge rank", () => {
  test.each([
    ["publicnode", "#1/3"],
    ["flashbots", "#1/3"],
    ["drpc", "#3/3"],
    ["ankr", "Measurement pending"],
  ])("%s reads %s", async (provider, label) => {
    expect(await badge(provider)).toContain(label);
  });
});

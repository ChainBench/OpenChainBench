import { afterEach, describe, expect, test } from "bun:test";
import { writeSnapshot, type SnapshotPayload } from "./snapshot";
import type { ProviderResult } from "@/types/benchmark";

const KEYS = ["KV_REST_API_URL", "KV_REST_API_TOKEN"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function row(slug: string, p50: number): ProviderResult {
  return {
    name: slug,
    slug,
    ms: { p50, p90: p50, p99: p50, mean: p50 },
    successRate: 100,
    availability: "live",
  };
}

function payload(results: ProviderResult[]): SnapshotPayload {
  return { results, extras: { series24h: {}, regions: {} }, sampleSize: 1, lastRunAt: "2026-12-10T00:00:00Z" };
}

function kvHolding(stored: SnapshotPayload): string[] {
  process.env.KV_REST_API_URL = "https://kv.example.com";
  process.env.KV_REST_API_TOKEN = "token";
  const writes: string[] = [];
  const value = JSON.stringify({ _v: 5, savedAt: Date.now() - 60_000, ...stored });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/set/")) {
      writes.push(url);
      return Response.json({ result: "OK" });
    }
    return Response.json({ result: value });
  }) as typeof fetch;
  return writes;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const NEGATIVE = [row("a", -12), row("b", -18), row("c", -25), row("d", -40)];

describe("writeSnapshot coverage guard", () => {
  test.each([
    ["a render that lost negative rows is not written", NEGATIVE.slice(0, 1), 0],
    ["a render with the same negative rows is written", NEGATIVE, 1],
  ])("%s", async (_name, results, expected) => {
    const writes = kvHolding(payload(NEGATIVE));
    writeSnapshot("perp-high-leverage-ev", payload(results));
    await settle();
    expect(writes).toHaveLength(expected);
  });
});

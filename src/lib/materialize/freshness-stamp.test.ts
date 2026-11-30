import { describe, expect, test } from "bun:test";
import { loadSpecsUncached, specToBenchmark } from "@/lib/materialize/load";
import type { Spec } from "@/lib/spec-schema";
import { stubPrometheus, type PromSample } from "@/test/prometheus-stub";

const STAMP = "ocb_test_last_refresh_timestamp_seconds";
const sample = (v: number): PromSample[] => [
  { metric: {}, value: [Date.now() / 1000, String(v)] },
];

let stampAgeOver: (range: string) => number | null = () => null;

stubPrometheus((query) => {
  const lookback = new RegExp(`last_over_time\\(${STAMP}\\[(\\w+)\\]\\)`);
  const stamp = query.match(lookback);
  if (stamp) {
    const age = stampAgeOver(stamp[1]);
    return age == null ? [] : sample(age);
  }
  if (query.includes(STAMP)) return [];
  if (query.includes("ok_rate_24h")) return sample(0.99);
  if (query.includes("increase_24h")) return sample(3000);
  if (query.includes("rpc_latency_milliseconds")) return sample(120);
  return [];
});

async function lastRunAgeSec(): Promise<number> {
  const specs = await loadSpecsUncached();
  const spec = specs.find((s) => s.slug === "abstract-rpc");
  if (!spec) throw new Error("abstract-rpc spec missing");
  const prometheus = { ...spec.prometheus, freshness_timestamp_metric: STAMP };
  const bench = await specToBenchmark({ ...spec, prometheus } as Spec);
  return (Date.now() - Date.parse(bench.lastRunAt ?? "")) / 1000;
}

describe("freshness stamp", () => {
  test("a stamp within the hour gives its age", async () => {
    stampAgeOver = (range) => (range === "1h" ? 300 : 7200);
    expect(await lastRunAgeSec()).toBeWithin(299, 360);
  });

  test("an outage longer than the hour keeps the last stamp", async () => {
    stampAgeOver = (range) => (range === "168h" ? 7200 : null);
    expect(await lastRunAgeSec()).toBeWithin(7199, 7260);
  });

  test("no stamp in the noindex window dates it to the epoch", async () => {
    stampAgeOver = () => null;
    expect(await lastRunAgeSec()).toBeGreaterThan(50 * 365 * 86_400);
  });
});

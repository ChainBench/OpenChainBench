import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RankedBarChart } from "@/components/ranked-bar-chart";
import { loadSpecsUncached, specToBenchmark } from "@/lib/materialize/load";
import { defaultViewFor, viewsForBenchmark } from "@/lib/views";
import { stubPrometheus, type PromSample } from "@/test/prometheus-stub";
import type { Benchmark } from "@/types/benchmark";

const EV_PCT: Record<string, number> = {
  papertrade: -22.3,
  "gains-x500": -32.5,
  "nova-x500": -29.1,
  "nova-x1000": -35.4,
  "aster-shield-profit": -25.5,
  "aster-shield-flat": -43.0,
  moon: -7.7,
};

const sample = (v: number): PromSample[] => [{ metric: {}, value: [Date.now() / 1000, String(v)] }];

stubPrometheus((query) => {
  if (query.startsWith("vector(")) return sample(0);
  if (query.startsWith("time()")) return sample(60);
  if (query.startsWith("count_over_time")) return sample(288);
  if (query.startsWith("clamp_max")) return sample(1);
  const product = query.match(/product="([^"]+)"/)?.[1];
  return product && product in EV_PCT ? sample(EV_PCT[product]) : [];
});

async function loadBench(): Promise<Benchmark> {
  const spec = (await loadSpecsUncached()).find((s) => s.slug === "perp-high-leverage-ev");
  if (!spec) throw new Error("perp-high-leverage-ev spec missing");
  return specToBenchmark(spec);
}

const text = (html: string) => html.replace(/<[^>]*>/g, " ");

describe("bench 317, every value negative", () => {
  test("ranked bars draw the ranked products, best first", async () => {
    const bench = await loadBench();
    const html = text(renderToStaticMarkup(<RankedBarChart benchmark={bench} />));
    expect(html).not.toContain("Nothing to show");
    const order = ["Papertrade", "Aster Shield, profit mode", "Nova x500", "Gains degen"];
    const at = order.map((name) => html.indexOf(` ${name} `));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  test("ranked bars scale by the size of the loss", async () => {
    const bench = await loadBench();
    const html = renderToStaticMarkup(<RankedBarChart benchmark={bench} />);
    const widths = [...html.matchAll(/width:([\d.]+)%/g)].map((m) => Number(m[1]));
    expect(widths.length).toBeGreaterThan(3);
    expect(Math.max(...widths)).toBe(100);
    expect(Math.min(...widths)).toBeGreaterThan(10);
  });

  test("a bench with values of both signs keeps every view", async () => {
    const bench = await loadBench();
    const mixed = {
      ...bench,
      results: bench.results.map((r, i) => (i === 0 ? { ...r, ms: { ...r.ms, p50: 4.2 } } : r)),
    };
    expect(viewsForBenchmark(mixed)).toEqual(viewsForBenchmark({ ...bench, results: [] }));
    expect(viewsForBenchmark(mixed)).toContain("distribution");
  });

  test("offers only the views that can draw a negative value", async () => {
    const bench = await loadBench();
    expect(viewsForBenchmark(bench)).toEqual(["timeseries", "rankedBar"]);
    expect(defaultViewFor(bench)).toBe("rankedBar");
  });
});

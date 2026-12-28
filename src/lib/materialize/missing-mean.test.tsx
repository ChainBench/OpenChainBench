import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LedgerTable } from "@/components/ledger-table";
import { loadSpecsUncached, specToBenchmark } from "@/lib/materialize/load";
import type { Spec } from "@/lib/spec-schema";
import { stubPrometheus, type PromSample } from "@/test/prometheus-stub";

const sample = (v: number): PromSample[] => [{ metric: {}, value: [Date.now() / 1000, String(v)] }];

let edgexCalls = 0;

stubPrometheus((query) => {
  if (query.startsWith("count")) return sample(720);
  if (!query.includes("[7d:1h]")) return sample(54);
  if (query.includes('"vest"')) return [];
  if (query.includes('"lighter"')) return sample(0);
  if (query.includes('"edgex"')) return edgexCalls++ === 0 ? [] : sample(12);
  return sample(12);
});

async function bench272(edit: (spec: Spec) => Spec = (spec) => spec) {
  const spec = (await loadSpecsUncached()).find((s) => s.slug === "perp-funding-cost-30d");
  if (!spec) throw new Error("perp-funding-cost-30d spec missing");
  return specToBenchmark(edit(spec));
}

const meanOf = (bench: Awaited<ReturnType<typeof bench272>>, slug: string) =>
  bench.results.find((r) => r.slug === slug)?.ms.mean;

test("a venue with no 7d data has no 7d figure", async () => {
  const bench = await bench272();
  expect(meanOf(bench, "vest")).toBeUndefined();
  expect(meanOf(bench, "hyperliquid")).toBe(12);

  const html = renderToStaticMarkup(<LedgerTable benchmark={bench} />);
  const cells = (name: string) =>
    (html.split("<tr").find((r) => r.includes(`>${name}<`)) ?? "")
      .split("<td")
      .map((c) => `<${c}`.replace(/<[^>]*>/g, "").trim());
  const name = (slug: string) => bench.results.find((r) => r.slug === slug)!.name;
  const at = cells(name("hyperliquid")).findIndex((c) => c.startsWith("12"));
  expect(at).toBeGreaterThan(0);
  expect(cells(name("vest"))[at]).toBe("-");
  expect(meanOf(bench, "lighter")).toBe(0);
  expect(cells(name("lighter"))[at]).toStartWith("0");
});

test("a 7d query that answers on the second try keeps its figure", async () => {
  edgexCalls = 0;
  expect(meanOf(await bench272(), "edgex")).toBe(12);
  expect(edgexCalls).toBe(2);
});

test("a bench without a mean query keeps its p50 as mean", async () => {
  const bench = await bench272((spec) => ({
    ...spec,
    providers: spec.providers.map((p) =>
      p.queries ? { ...p, queries: { ...p.queries, mean: undefined } } : p,
    ),
  }));
  expect(meanOf(bench, "vest")).toBe(54);
});

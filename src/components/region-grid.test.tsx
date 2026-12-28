import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  draftPlaceholderForSpec,
  loadSpecsUncached,
  specToBenchmark,
} from "@/lib/materialize/load";
import { stubPrometheus, type PromSample } from "@/test/prometheus-stub";
import type { Benchmark, RegionPoint } from "@/types/benchmark";
import { RegionGrid } from "./region-grid";

const sample = (v: number): PromSample[] => [
  { metric: {}, value: [Date.now() / 1000, String(v)] },
];

stubPrometheus((query) => {
  if (query.includes('region="sgp"')) return [];
  if (query.includes('region="us-east"')) return sample(13);
  if (query.includes('region="eu-west"')) return sample(56);
  return sample(20);
});

async function bench033() {
  const specs = await loadSpecsUncached();
  const spec = specs.find((s) => s.slug === "evm-quote-latency");
  if (!spec) throw new Error("evm-quote-latency spec missing");
  return spec;
}

function gridRows(benchmark: Benchmark) {
  const html = renderToStaticMarkup(<RegionGrid benchmark={benchmark} />);
  return [...html.matchAll(/<tr class="([^"]*)">(.*?)<\/tr>/g)].map(
    ([, className, row]) => ({
      row,
      muted: className.includes("opacity-65"),
      values: [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)]
        .slice(2)
        .map((m) => m[1].replace(/<[^>]+>/g, "")),
      widths: [...row.matchAll(/width:([\d.]+)%/g)].map((m) => m[1]),
    })
  );
}

test("bench 033 fills its Singapore column", async () => {
  const regions: Record<string, RegionPoint[]> = {
    nordstern: [
      { region: "us-east", p50: 13 },
      { region: "eu-west", p50: 56 },
      { region: "ap-southeast", p50: 15 },
    ],
    sushiswap: [{ region: "ap-southeast", p50: 30 }],
  };
  const placeholder = draftPlaceholderForSpec(await bench033());
  const benchmark = {
    ...placeholder,
    results: [
      { ...placeholder.results[0], slug: "nordstern", name: "Nordstern" },
      { ...placeholder.results[0], slug: "sushiswap", name: "SushiSwap" },
    ],
    extras: { ...placeholder.extras, regions },
  };

  const rows = gridRows(benchmark).map(({ muted, values, widths }) => ({
    muted,
    values,
    widths,
  }));

  expect(rows).toEqual([
    {
      muted: false,
      values: ["13 ms", "56 ms", "15 ms"],
      widths: ["100", "100", "50"],
    },
    { muted: false, values: ["—", "—", "30 ms"], widths: ["100"] },
  ]);
});

test("a region with no p50 reads — instead of the global p50", async () => {
  const benchmark = await specToBenchmark(await bench033());
  const mobula = gridRows(benchmark).find((r) => r.row.includes(">Mobula<"));

  expect(mobula?.values).toEqual(["13 ms", "56 ms", "—"]);
});

test("a column whose p50s are all 0 draws the floor bar", async () => {
  const placeholder = draftPlaceholderForSpec(await bench033());
  const benchmark = {
    ...placeholder,
    results: [{ ...placeholder.results[0], slug: "nordstern" }],
    extras: {
      ...placeholder.extras,
      regions: { nordstern: [{ region: "us-east" as const, p50: 0 }] },
    },
  };

  expect(gridRows(benchmark)[0].widths).toEqual(["4"]);
});

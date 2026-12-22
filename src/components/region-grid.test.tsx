import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  draftPlaceholderForSpec,
  loadSpecsUncached,
} from "@/lib/materialize/load";
import type { RegionPoint } from "@/types/benchmark";
import { RegionGrid } from "./region-grid";

test("bench 033 fills its Singapore column", async () => {
  const specs = await loadSpecsUncached();
  const spec = specs.find((s) => s.slug === "evm-quote-latency");
  if (!spec) throw new Error("evm-quote-latency spec missing");
  const points: RegionPoint[] = [
    { region: "us-east", p50: 13 },
    { region: "eu-west", p50: 56 },
    { region: "ap-southeast", p50: 15 },
  ];
  const placeholder = draftPlaceholderForSpec(spec);
  const benchmark = {
    ...placeholder,
    results: [
      { ...placeholder.results[0], slug: "nordstern", name: "Nordstern" },
    ],
    extras: {
      ...placeholder.extras,
      regions: { nordstern: points },
    },
  };

  const html = renderToStaticMarkup(<RegionGrid benchmark={benchmark} />);
  const cells = [...html.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
  const values = cells.slice(2).map((c) => c.replace(/<[^>]+>/g, ""));

  expect(values).toEqual(["13 ms", "56 ms", "15 ms"]);
});

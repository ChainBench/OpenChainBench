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
  const regions: Record<string, RegionPoint[]> = {
    nordstern: [
      { region: "us-east", p50: 13 },
      { region: "eu-west", p50: 56 },
      { region: "ap-southeast", p50: 15 },
    ],
    sushiswap: [{ region: "ap-southeast", p50: 30 }],
  };
  const placeholder = draftPlaceholderForSpec(spec);
  const benchmark = {
    ...placeholder,
    results: [
      { ...placeholder.results[0], slug: "nordstern", name: "Nordstern" },
      { ...placeholder.results[0], slug: "sushiswap", name: "SushiSwap" },
    ],
    extras: { ...placeholder.extras, regions },
  };

  const html = renderToStaticMarkup(<RegionGrid benchmark={benchmark} />);
  const rows = [...html.matchAll(/<tr class="([^"]*)">(.*?)<\/tr>/g)].map(
    ([, className, row]) => ({
      muted: className.includes("opacity-65"),
      values: [...row.matchAll(/<td[^>]*>(.*?)<\/td>/g)]
        .slice(2)
        .map((m) => m[1].replace(/<[^>]+>/g, "")),
      widths: [...row.matchAll(/width:([\d.]+)%/g)].map((m) => m[1]),
    })
  );

  expect(rows).toEqual([
    {
      muted: false,
      values: ["13 ms", "56 ms", "15 ms"],
      widths: ["100", "100", "50"],
    },
    { muted: false, values: ["—", "—", "30 ms"], widths: ["100"] },
  ]);
});

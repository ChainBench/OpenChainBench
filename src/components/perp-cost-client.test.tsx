import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCostModel } from "@/lib/perp-cost-model";
import { CrossoverNote, PerpCostClient } from "./perp-cost-client";

describe("PerpCostClient high-leverage set", () => {
  const html = renderToStaticMarkup(
    <PerpCostClient venueSet="highLeverage" leveragePicks={[500, 1000]} />,
  );
  const costTable = (html.match(/<table[\s\S]*?<\/table>/)?.[0] ?? "").replace(/<[^>]+>/g, " ");

  test("lists the 500x and 1000x products and none of the order books", () => {
    for (const name of ["Gains", "Nova", "BTC x1000", "Papertrade", "Aster", "moon.com"]) {
      expect(costTable).toContain(name);
    }
    for (const name of ["Lighter", "Hyperliquid", "dYdX", "GMX", "Paradex", "edgeX", "Extended"]) {
      expect(costTable).not.toContain(name);
    }
  });

  test("offers only the 500x and 1000x jumps", () => {
    const jumps = [...html.matchAll(/aria-pressed="(?:true|false)"[^>]*>(\d+)x</g)].map((m) => m[1]);
    expect(jumps).toEqual(["500", "1000"]);
  });
});

const noteFor = (margin: number) =>
  renderToStaticMarkup(
    <CrossoverNote model={computeCostModel({ side: "long", margin, leverage: 1000, market: "BTC", move: 0.002 })} />,
  ).replace(/<[^>]+>/g, "");

describe("CrossoverNote", () => {
  test("names Papertrade's position cap when the trade is over it", () => {
    expect(noteFor(50_000)).toBe(
      "Papertrade is not open for this trade: it takes positions up to $10,000,000, so there is no crossover to show.",
    );
  });

  test("states the crossover while Papertrade is open", () => {
    expect(noteFor(1000)).toStartWith("Against ");
  });
});

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCostModel } from "@/lib/perp-cost-model";
import { CrossoverNote } from "./perp-cost-client";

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

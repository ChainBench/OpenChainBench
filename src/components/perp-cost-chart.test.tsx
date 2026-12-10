import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCostModel } from "@/lib/perp-cost-model";
import { PerpCostChart } from "./perp-cost-chart";

describe("PerpCostChart", () => {
  test("draws one series per open venue, each in its own colour", () => {
    const model = computeCostModel({ margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const html = renderToStaticMarkup(<PerpCostChart model={model} market="BTC" />);
    const strokes = [...html.matchAll(/<path d="[^"]+" fill="none" stroke="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(model.live.map((r) => r.venue.id)).toContain("aster-shield-profit");
    expect(strokes).toHaveLength(model.live.length);
    expect(new Set(strokes).size).toBe(strokes.length);
  });
});

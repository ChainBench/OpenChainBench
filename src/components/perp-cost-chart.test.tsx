import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCostModel } from "@/lib/perp-cost-model";
import { PerpCostChart } from "./perp-cost-chart";

describe("PerpCostChart", () => {
  test("draws one series per open venue, each in its own colour", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const html = renderToStaticMarkup(<PerpCostChart model={model} market="BTC" />);
    const strokes = [...html.matchAll(/<path d="[^"]+" fill="none" stroke="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(model.live.map((r) => r.venue.id)).toContain("aster-shield-profit");
    expect(strokes).toHaveLength(model.live.length);
    expect(new Set(strokes).size).toBe(strokes.length);
  });

  test("scroll wrapper is a focusable region", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const html = renderToStaticMarkup(<PerpCostChart model={model} market="BTC" />);
    expect(html).toContain(
      '<div class="overflow-x-auto" tabindex="0" role="region" aria-label="Cost of the trade as the price move grows">',
    );
  });

  test("shows a crossover below 0.001% as non-zero", () => {
    const measured = computeCostModel({ side: "long", margin: 1000, leverage: 40, market: "BTC", move: 0.002 });
    const model = { ...measured, crossoverMove: 3e-6 };
    const html = renderToStaticMarkup(<PerpCostChart model={model} market="BTC" />);
    expect(model.rival?.venue.id).toBe("lighter");
    expect(html).toContain("crosses at 0.0003%</text>");
    expect(html).toContain("crosses Lighter at a 0.0003% move.");
  });

  test("keeps three decimals for an ordinary crossover", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const html = renderToStaticMarkup(<PerpCostChart model={model} market="BTC" />);
    expect(html).toContain("crosses at 0.195%</text>");
  });

  test("does not draw flat lines or label them flat when closing scales with PnL", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const html = renderToStaticMarkup(<PerpCostChart model={model} market="BTC" />);
    expect(html).not.toContain("flat line");
    expect(html).toContain("Gains x500 degen, fixed $200.59");
    const pathMatch = html.match(/<path d="([^"]+)" fill="none" stroke="[^"]+" stroke-width="2"/);
    expect(pathMatch).not.toBeNull();
    const ys = [...pathMatch![1].matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1]));
    expect(ys[ys.length - 1]).toBeLessThan(ys[0]);
  });
});

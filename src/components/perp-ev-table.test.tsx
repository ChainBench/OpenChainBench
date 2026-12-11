import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { computeEvModel, type EvModel } from "@/lib/perp-cost-ev";
import { computeCostModel } from "@/lib/perp-cost-model";
import { PerpEvTable } from "./perp-ev-table";

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
  bfcacheId: "test",
};

const render = (model: EvModel) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <PerpEvTable model={model} heading="h2" />
    </AppRouterContext.Provider>,
  );

const at = (leverage: number) =>
  computeEvModel(computeCostModel({ side: "long", margin: 1000, leverage, market: "BTC", move: 2e-3 }));

describe("PerpEvTable", () => {
  test("names the best venue and lists every open one, best first", () => {
    const model = at(500);
    const html = render(model);
    expect(html).toContain("Best expected result at 500x on BTC");
    const order = model.rows.map((r) => html.indexOf(`>${r.row.venue.sub}<`));
    expect(order.every((pos) => pos > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain("PAPER");
  });

  test("a lower-bound venue is never named best", () => {
    const model = at(500);
    expect(model.rows[0]?.row.venue.lowerBound).toBe(true);
    const html = render(model);
    expect(html).toContain(">Papertrade</strong>");
    expect(html).not.toContain(">moon.com</strong>");
    expect(html).toContain("moon.com</a> ranks above it only at its fee floor, a lower bound.");
    const rankCells = [...html.matchAll(/<tr[^>]*><td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]);
    expect(rankCells[0]).toContain("not ranked");
    expect(rankCells.slice(1)).toEqual(rankCells.slice(1).map((_, i) => String(i + 1)));
  });

  test("says why there is nothing to weigh when no venue is open", () => {
    const html = render({ ...at(500), rows: [] });
    expect(html).toContain("No venue in this set can open 500x on BTC");
    expect(html).not.toContain("<table");
  });

  test("the borrowing note names only the venues in the table", () => {
    const note = (model: EvModel) =>
      render(model).replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").match(/a year on BTC\.(.*?) Funding/)?.[1];
    expect(note(at(100))).toBe(
      " Gains and Nova rates were read on the same day; GMX v2's and moon.com's rates are not read, so their rows leave it out.",
    );
    expect(note(at(1000))).toBe(
      " Nova rates were read on the same day; moon.com's rate is not read, so its row leaves it out.",
    );
    const papertrade = at(1000);
    expect(note({ ...papertrade, rows: papertrade.rows.filter((r) => r.row.venue.id === "papertrade") })).toBe("");
  });
});

import { describe, expect, test } from "bun:test";
import { computeCostModel, type Market, type Side } from "@/lib/perp-cost-model";
import { centsApart, costBreakdown, usdCents, versusNext } from "./perp-cost-cells";

const dollarsIn = (text: string) =>
  [...text.matchAll(/\$([\d,]+(?:\.\d+)?)/g)].map((m) => Number(m[1].replaceAll(",", "")));

const rowOf = (id: string, margin: number, move: number, market: Market = "BTC", leverage = 500) =>
  computeCostModel({ side: "long", margin, leverage, market, move }).live.find(
    (r) => r.venue.id === id,
  )!;

describe("usdCents", () => {
  test("keeps the cents under $10,000 and drops them above", () => {
    expect(usdCents(200)).toBe("$200.00");
    expect(usdCents(9_999.994)).toBe("$9,999.99");
    expect(usdCents(15_960.4)).toBe("$15,960");
    expect(usdCents(9_999.996)).toBe("$10,000");
  });
});

describe("centsApart", () => {
  test("two venues at the same cost to the cent are 0 apart", () => {
    const [first, second] = computeCostModel({
      side: "long",
      margin: 1000,
      leverage: 500,
      market: "BTC",
      move: 0.005,
    }).live;
    expect([first.venue.id, second.venue.id].sort()).toEqual(["gains-degen", "nova-degen"]);
    expect(versusNext(first.cost, second.cost)).toEqual({ gap: "$0.00", verdict: "same cost as" });
    expect(centsApart(1150.225, 1000)).toBe(150.22);
  });

  test("two costs under a cent apart read as the cells round them", () => {
    expect(centsApart(0.0151, 0.0049)).toBe(0.02);
    expect(versusNext(199.996, 200.004).verdict).toBe("same cost as");
    expect(versusNext(0.0049, 0.0151)).toEqual({ gap: "$0.02", verdict: "cheaper than" });
  });
});

describe("costBreakdown", () => {
  test("an oracle pool closes on the opening size", () => {
    expect(costBreakdown(rowOf("gains-degen", 1000, 0.002))).toBe("$100.00 open + $100.00 close");
  });

  test("names the gain fee and the profit cap", () => {
    expect(costBreakdown(rowOf("aster-shield-profit", 1000, 0.002))).toBe(
      "$50.00 open + $50.10 close + $89.99 of the gain",
    );
    expect(costBreakdown(rowOf("aster-shield-flat", 10_000, 0.02))).toBe(
      "$2,000 open + $2,040 close + $15,960 over the profit cap",
    );
  });

  test("the parts and the cost round the same way", () => {
    const flat = rowOf("aster-shield-flat", 500, 0.002, "ETH");
    expect(usdCents(flat.cost)).toBe("$275.27");
    expect(costBreakdown(flat)).toBe("$137.50 open + $137.77 close");
  });

  test("leaves out a cost too small to split in cents", () => {
    const gmx = rowOf("gmx", 1, 0.002, "BTC", 10);
    expect(usdCents(gmx.cost)).toBe("$0.01");
    expect(costBreakdown(gmx)).toBeNull();
  });

  test("leaves out venues with no fee on notional", () => {
    expect(costBreakdown(rowOf("papertrade", 1000, 0.002))).toBeNull();
    expect(costBreakdown(rowOf("moon", 1000, 0.002))).toBeNull();
  });

  test("its parts add up to the cost shown", () => {
    let checked = 0;
    for (const [side, market] of [
      ["long", "BTC"],
      ["short", "BTC"],
      ["long", "ETH"],
      ["short", "ETH"],
    ] as [Side, Market][]) {
      for (const margin of [1, 100, 500, 1000, 1000.03, 20_000]) {
        for (const leverage of [2, 10, 50, 100, 500]) {
          for (const move of [0.0001, 0.002, 0.01, 0.02]) {
            const model = computeCostModel({ side, margin, leverage, market, move });
            for (const row of model.live) {
              const breakdown = costBreakdown(row);
              if (breakdown === null) continue;
              const sum = dollarsIn(breakdown).reduce((a, b) => a + b, 0);
              expect(sum).toBeCloseTo(dollarsIn(usdCents(row.cost))[0], 6);
              checked += 1;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(600);
  });
});

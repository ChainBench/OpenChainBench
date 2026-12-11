import { describe, expect, test } from "bun:test";
import { computeCostModel, type Side } from "@/lib/perp-cost-model";
import { costBreakdown, usdCents } from "./perp-cost-cells";

const dollarsIn = (text: string) =>
  [...text.matchAll(/\$([\d,]+(?:\.\d+)?)/g)].map((m) => Number(m[1].replaceAll(",", "")));

const rowOf = (id: string, margin: number, move: number) =>
  computeCostModel({ side: "long", margin, leverage: 500, market: "BTC", move }).live.find(
    (r) => r.venue.id === id,
  )!;

describe("usdCents", () => {
  test("keeps the cents under $10,000 and drops them above", () => {
    expect(usdCents(200)).toBe("$200.00");
    expect(usdCents(9_999.994)).toBe("$9,999.99");
    expect(usdCents(15_960.4)).toBe("$15,960");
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

  test("leaves out venues with no fee on notional", () => {
    expect(costBreakdown(rowOf("papertrade", 1000, 0.002))).toBeNull();
    expect(costBreakdown(rowOf("moon", 1000, 0.002))).toBeNull();
  });

  test("its parts add up to the cost shown", () => {
    let checked = 0;
    for (const side of ["long", "short"] as Side[]) {
      for (const margin of [1, 100, 1000, 1000.03, 20_000]) {
        for (const leverage of [2, 10, 50, 100, 500]) {
          for (const move of [0.0001, 0.002, 0.01, 0.02]) {
            const model = computeCostModel({ side, margin, leverage, market: "BTC", move });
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
    expect(checked).toBeGreaterThan(300);
  });
});

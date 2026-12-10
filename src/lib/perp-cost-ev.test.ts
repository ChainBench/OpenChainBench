import { describe, expect, test } from "bun:test";
import {
  computeEvModel,
  expectedHoldHours,
  takeProfitProbability,
} from "@/lib/perp-cost-ev";
import { computeCostModel, LEVERAGE_RANGE, type Market } from "@/lib/perp-cost-model";

const evAt = (input: Parameters<typeof computeCostModel>[0]) =>
  computeEvModel(computeCostModel(input));

const MARKETS: Market[] = ["BTC", "ETH"];
const LEVERAGES = [1, 10, 25, 50, 100, 200, 500, 1000];
const MOVES = [1e-5, 2e-4, 2e-3, 2e-2];

describe("barrier", () => {
  test("take profit first is r/(r+m), and the hold is m·r/σ²", () => {
    expect(takeProfitProbability(0.001, 0.0009)).toBeCloseTo(0.4737, 4);
    const seconds = expectedHoldHours(0.001, 0.0009, 0.6) * 3600;
    expect(seconds).toBeCloseTo(78.84, 1);
  });
});

describe("computeEvModel", () => {
  test("EV equals the probability-weighted outcomes", () => {
    for (const market of MARKETS) {
      for (const leverage of LEVERAGES) {
        for (const move of MOVES) {
          const { cost, rows } = evAt({ margin: 1000, leverage, market, move });
          for (const ev of rows) {
            const { row } = ev;
            const borrow = -(ev.parts.borrowing ?? 0);
            const openFeeOnTop =
              (row.venue.feeInTrigger ? 0 : row.venue.takerBps * 1e-4 * cost.notional) +
              (row.venue.openFeeOfMargin ?? 0) * cost.margin;
            const win = cost.rawGain - row.cost - borrow;
            const lose =
              row.venue.onLiquidation.kind === "forfeit"
                ? -cost.margin - openFeeOnTop - borrow
                : -(cost.margin * (1 - row.equityLeftPct)) - row.flatCost - borrow;
            const direct = ev.pTakeProfit * win + (1 - ev.pTakeProfit) * lose;
            expect(ev.ev).toBeCloseTo(direct, 6);
          }
        }
      }
    }
  });

  test("Gains x500 borrowing costs 2.68% of margin an hour on BTC", () => {
    const { rows } = evAt({ margin: 1000, leverage: 500, market: "BTC", move: 2e-3 });
    const degen = rows.find((r) => r.row.venue.id === "gains-degen");
    expect(degen).toBeDefined();
    const perHour = -(degen?.parts.borrowing ?? 0) / (degen?.holdHours ?? 1) / 1000;
    expect(perHour).toBeCloseTo(0.0268, 4);
  });

  test("liquidation mints PAPER on the whole margin", () => {
    const { rows } = evAt({ margin: 1000, leverage: 1000, market: "BTC", move: 2e-3 });
    const papertrade = rows.find((r) => r.row.venue.id === "papertrade");
    expect(papertrade?.mintedOnLoss?.token).toBe("PAPER");
    const expected = (1 - (papertrade?.pTakeProfit ?? 0)) * 1000 * 10.69;
    expect(papertrade?.mintedOnLoss?.amount).toBeCloseTo(expected, 6);
  });

  test("rows are ranked best EV first and every figure is finite", () => {
    for (const market of MARKETS) {
      for (const leverage of [LEVERAGE_RANGE.min, 500, LEVERAGE_RANGE.max]) {
        for (const margin of [1, 1e9]) {
          const { rows } = evAt({ margin, leverage, market, move: 1e-5 });
          rows.forEach((r, i) => {
            expect(Number.isFinite(r.ev)).toBe(true);
            expect(Number.isFinite(r.holdHours)).toBe(true);
            if (i > 0) expect(r.ev).toBeLessThanOrEqual(rows[i - 1]?.ev ?? Infinity);
          });
        }
      }
    }
  });
});

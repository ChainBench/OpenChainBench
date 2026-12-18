import { describe, expect, test } from "bun:test";
import {
  computeEvModel,
  expectedHoldHours,
  expectedHoldToTakeProfitHours,
  REALIZED_VOLATILITY,
  takeProfitProbability,
} from "@/lib/perp-cost-ev";
import {
  borrowPerHourAt,
  computeCostModel,
  LEVERAGE_RANGE,
  type Market,
} from "@/lib/perp-cost-model";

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

  test("weighted barrier holds sum to the hold", () => {
    const [move, room, vol] = [0.001, 0.0009, 0.6];
    const p = takeProfitProbability(move, room);
    const toTakeProfit = expectedHoldToTakeProfitHours(move, room, vol);
    const toLiquidation = expectedHoldToTakeProfitHours(room, move, vol);
    expect(p * toTakeProfit + (1 - p) * toLiquidation).toBeCloseTo(
      expectedHoldHours(move, room, vol),
      12,
    );
    expect(toTakeProfit).toBeGreaterThan(toLiquidation);
  });
});

describe("computeEvModel", () => {
  test("EV equals the probability-weighted outcomes", () => {
    for (const market of MARKETS) {
      for (const leverage of LEVERAGES) {
        for (const move of MOVES) {
          const { cost, rows } = evAt({ side: "long", margin: 1000, leverage, market, move });
          for (const ev of rows) {
            const { row } = ev;
            const forfeits = row.venue.onLiquidation.kind === "forfeit";
            const openFeeOnTop =
              (row.venue.feeInTrigger ? 0 : row.venue.takerBps * 1e-4 * cost.notional) +
              (row.venue.openFeeOfMargin ?? 0) * cost.margin;
            const rate = borrowPerHourAt(row.venue, market, cost.notional) ?? 0;
            const room = row.roomPct! / 100;
            const vol = REALIZED_VOLATILITY.annual[market];
            const borrowToWin =
              rate * cost.notional * expectedHoldToTakeProfitHours(move, room, vol);
            const borrowToLose =
              rate * cost.notional * expectedHoldToTakeProfitHours(room, move, vol);
            const win = cost.rawGain - row.cost - borrowToWin;
            const lose = forfeits
              ? -cost.margin - openFeeOnTop
              : -(cost.margin * (1 - row.equityLeftPct)) - row.flatCost - borrowToLose;
            const direct = ev.pTakeProfit * win + (1 - ev.pTakeProfit) * lose;
            expect(ev.ev).toBeCloseTo(direct, 6);
          }
        }
      }
    }
  });

  test("Gains x500 borrowing: floor, then linear, then cap", () => {
    for (const market of MARKETS) {
      const perDollar = (margin: number) => {
        const { cost, rows } = evAt({ side: "long", margin, leverage: 500, market, move: 2e-3 });
        const degen = rows.find((r) => r.row.venue.id === "gains-degen");
        return (degen?.parts.borrowing ?? Number.NaN) / cost.notional;
      };
      expect(perDollar(200)).toBeCloseTo(perDollar(1000), 12);
      expect(perDollar(3000) / perDollar(2000)).toBeCloseTo(1.5, 9);
      expect(perDollar(5000)).toBeCloseTo(perDollar(6000), 12);
    }
  });

  test("Nova borrowing is a flat rate whatever the size", () => {
    const perDollar = (id: string, leverage: number, margin: number) => {
      const { cost, rows } = evAt({ side: "long", margin, leverage, market: "BTC", move: 2e-3 });
      const ev = rows.find((r) => r.row.venue.id === id);
      return (ev?.parts.borrowing ?? Number.NaN) / cost.notional;
    };
    for (const [id, leverage] of [["nova-std", 100], ["nova-1000", 1000]] as const) {
      expect(perDollar(id, leverage, 100)).toBeLessThan(0);
      expect(perDollar(id, leverage, 100) / perDollar(id, leverage, 10_000)).toBeCloseTo(1, 9);
    }
    expect(perDollar("nova-degen", 500, 1000)).toBeCloseTo(0, 12);
  });

  test("liquidation mints PAPER on the whole margin", () => {
    const { rows } = evAt({ side: "long", margin: 1000, leverage: 1000, market: "BTC", move: 2e-3 });
    const papertrade = rows.find((r) => r.row.venue.id === "papertrade");
    expect(papertrade?.mintedOnLoss?.token).toBe("PAPER");
    const expected = (1 - (papertrade?.pTakeProfit ?? 0)) * 1000 * 10.69;
    expect(papertrade?.mintedOnLoss?.amount).toBeCloseTo(expected, 6);
  });

  test("rows are ranked best EV first and every figure is finite", () => {
    for (const market of MARKETS) {
      for (const leverage of [LEVERAGE_RANGE.min, 500, LEVERAGE_RANGE.max]) {
        for (const margin of [1, 1e9]) {
          const { rows } = evAt({ side: "long", margin, leverage, market, move: 1e-5 });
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

import { describe, expect, test } from "bun:test";
import {
  computeCostModel,
  crossoverMove,
  feeLegFraction,
  gainsStandardThresholdPct,
  isOpenAt,
  LEVERAGE_RANGE,
  type Market,
  maxLeverageOn,
  MOVE_RANGE,
  moonKeep,
  papertradeKeep,
  tradeCost,
  unavailableReason,
  VENUES,
} from "@/lib/perp-cost-model";

const MARKETS: Market[] = ["BTC", "ETH"];

// A calculator fails quietly: a negative net rendered as a gain, a liquidation
// distance that goes negative past a venue's own maximum, a crowned row that
// actually loses money. These assert what must hold rather than eyeball it.

describe("papertradeKeep", () => {
  test("it is a fraction on every move, and zero at or below the deadband", () => {
    for (const market of MARKETS) {
      for (const move of [0, 1e-9, 2e-5, 2.1e-5, 1e-4, 1e-3, 0.01, 0.5, 1, 10]) {
        const keep = papertradeKeep(market, move);
        expect(Number.isFinite(keep)).toBe(true);
        expect(keep).toBeGreaterThanOrEqual(0);
        expect(keep).toBeLessThanOrEqual(0.9 * 0.98);
      }
      expect(papertradeKeep(market, 1e-6)).toBe(0);
    }
  });

  test("payout rises with the move", () => {
    for (const market of MARKETS) {
      let previous = -1;
      for (let move = 1e-6; move <= 0.5; move *= 1.002) {
        const payout = move * papertradeKeep(market, move);
        expect(payout).toBeGreaterThanOrEqual(previous);
        previous = payout;
      }
    }
  });

  test("BTC keeps 74% at 0.1% and 88% at 1%", () => {
    const beforeWinFee = (move: number) => papertradeKeep("BTC", move) / 0.98;
    expect(beforeWinFee(0.001)).toBeCloseTo(0.739, 3);
    expect(beforeWinFee(0.01)).toBeCloseTo(0.881, 3);
  });

  test("BTC keeps 27% at the holdback peak", () => {
    expect(papertradeKeep("BTC", 3.4e-4)).toBeCloseTo(0.2704, 3);
  });

  test("it approaches one minus the base rate and the win fee, from below", () => {
    const ceiling = 0.9 * 0.98;
    expect(papertradeKeep("BTC", 100)).toBeLessThan(ceiling);
    expect(papertradeKeep("BTC", 100)).toBeCloseTo(ceiling, 4);
  });
});

describe("gainsStandardThresholdPct", () => {
  test("it stays inside the two thresholds the contract publishes", () => {
    for (const lev of [1, 1.1, 24.9, 25, 42.5, 60, 60.1, 200, 1e6]) {
      const threshold = gainsStandardThresholdPct(lev);
      expect(threshold).toBeLessThanOrEqual(90);
      expect(threshold).toBeGreaterThanOrEqual(75);
    }
  });

  test("it is flat outside the interpolated band and linear inside it", () => {
    expect(gainsStandardThresholdPct(1)).toBe(90);
    expect(gainsStandardThresholdPct(25)).toBe(90);
    expect(gainsStandardThresholdPct(60)).toBe(75);
    expect(gainsStandardThresholdPct(1e6)).toBe(75);
    expect(gainsStandardThresholdPct(42.5)).toBeCloseTo(82.5, 9);
  });
});

describe("every venue holds across its whole leverage range", () => {
  for (const market of MARKETS) {
    for (const venue of VENUES) {
      const mx = maxLeverageOn(venue, market);
      if (mx === null) continue;
      test(`${venue.id} on ${market}`, () => {
        expect(mx).toBeGreaterThan(0);
        expect(venue.minLeverage).toBeGreaterThan(0);
        expect(venue.minLeverage).toBeLessThanOrEqual(mx);

        const legFee = feeLegFraction(venue, market, 1_000);
        expect(legFee).toBeGreaterThanOrEqual(0);
        expect(legFee).toBeLessThan(0.01);

        // An implied cap is approached and not offered, so the boundary itself
        // sits outside the range and must not be asserted on.
        const top = venue.impliedCap ? mx * (1 - 1e-6) : mx;
        const step = Math.max((top - venue.minLeverage) / 200, 0.05);
        for (let lev = venue.minLeverage; lev <= top; lev += step) {
          const row = computeCostModel({ side: "long", margin: 1000, leverage: lev, market, move: 0.002 }).live.find(
            (r) => r.venue.id === venue.id,
          );
          expect(row, `${venue.id} must be open at ${lev}x`).toBeDefined();
          expect(row!.roomPct).not.toBeNull();
          expect(row!.roomPct!).toBeGreaterThan(0);
          expect(row!.roomPct!).toBeLessThanOrEqual(100);
          expect(row!.equityLeftPct).toBeGreaterThanOrEqual(0);
          expect(row!.equityLeftPct).toBeLessThanOrEqual(1);
          expect(Number.isFinite(row!.cost)).toBe(true);
        }
      });
    }
  }
});

describe("order-book spread", () => {
  const PRICE_TICK = { BTC: 1, ETH: 0.1 } as const;
  const MEASURED_WINDOW_HIGH = { BTC: 60_000, ETH: 1_700 } as const;

  test("a taker pays at least half a price tick on each leg", () => {
    for (const id of ["hyperliquid", "extended"]) {
      const venue = VENUES.find((v) => v.id === id)!;
      for (const m of MARKETS) {
        const halfTickBps = (PRICE_TICK[m] / 2 / MEASURED_WINDOW_HIGH[m]) * 1e4;
        const spreadLegBps = feeLegFraction(venue, m, 1_000) * 1e4 - venue.takerBps;
        expect(spreadLegBps, `${id} ${m}`).toBeGreaterThanOrEqual(halfTickBps);
      }
    }
  });

  test("the spread grows with the trade's size between the sizes read", () => {
    const lighterCost = (margin: number) =>
      computeCostModel({ side: "long", margin, leverage: 50, market: "BTC", move: 0.002 }).live.find(
        (r) => r.venue.id === "lighter",
      )?.flatCost;
    const at50k = 0.4395 + (40_000 / 90_000) * (1.017 - 0.4395);
    expect(lighterCost(10)).toBeCloseTo(2 * 0.2919e-4 * 500, 9);
    expect(lighterCost(20)).toBeCloseTo(2 * 0.2919e-4 * 1_000, 9);
    expect(lighterCost(1_000)).toBeCloseTo(2 * at50k * 1e-4 * 50_000, 9);
    expect(lighterCost(2_000)).toBeCloseTo(2 * 1.017e-4 * 100_000, 9);
  });

  test("a book is left out above the largest size it filled", () => {
    const at = (margin: number) =>
      computeCostModel({ side: "long", margin, leverage: 50, market: "BTC", move: 0.002 });
    expect(at(2_000).live.some((r) => r.venue.id === "paradex")).toBe(true);

    const over = at(2_001).unavailable.find((r) => r.venue.id === "paradex");
    expect(over?.unmeasuredAboveUsd).toBe(100_000);
    expect(over && unavailableReason(over, 50)).toBe(
      "its order book was read up to $100,000 a trade",
    );
    expect(at(2_001).live.some((r) => r.venue.id === "dydx")).toBe(true);
  });
});

describe("isOpenAt", () => {
  test("a published cap includes its boundary and an implied one excludes it", () => {
    const gmx = VENUES.find((v) => v.id === "gmx")!;
    const dydx = VENUES.find((v) => v.id === "dydx")!;
    expect(isOpenAt(gmx, "BTC", 199.9)).toBe(true);
    expect(isOpenAt(gmx, "BTC", 200)).toBe(false);
    expect(isOpenAt(dydx, "BTC", 50)).toBe(true);
    expect(isOpenAt(dydx, "BTC", 50.1)).toBe(false);
  });

  test("Nova x1000 opens at 1000x only, on BTC and ETH", () => {
    const nova = VENUES.find((v) => v.id === "nova-1000")!;
    for (const market of ["BTC", "ETH"] as const) {
      expect(isOpenAt(nova, market, 999)).toBe(false);
      expect(isOpenAt(nova, market, 1000)).toBe(true);
      const model = computeCostModel({ side: "long", margin: 1000, leverage: 1000, market, move: 0.002 });
      expect(model.live.map((r) => r.venue.id)).toContain("nova-1000");
    }
  });

  test("Gains degen opens from 500x to 1000x on BTC and ETH", () => {
    const degen = VENUES.find((v) => v.id === "gains-degen")!;
    for (const market of ["BTC", "ETH"] as const) {
      expect(isOpenAt(degen, market, 499)).toBe(false);
      expect(isOpenAt(degen, market, 500)).toBe(true);
      expect(isOpenAt(degen, market, 1000)).toBe(true);
    }
  });

  test("Gains degen trades on the x1000 pair above 700x", () => {
    const row = (leverage: number) =>
      computeCostModel({ side: "long", margin: 1000, leverage, market: "BTC", move: 0.002 }).live.find(
        (r) => r.venue.id === "gains-degen",
      )!;
    expect(feeLegFraction(row(700).venue, "BTC", 700_000) * 1e4).toBeCloseTo(2.0, 12);
    expect(row(700).roomPct).toBeCloseTo(((0.8 - 2 * 0.0002 * 700) / 700) * 100, 12);
    expect(feeLegFraction(row(701).venue, "BTC", 701_000) * 1e4).toBeCloseTo(1.5, 12);
    expect(row(1000).roomPct).toBeCloseTo(((0.9 - 2 * 0.00015 * 1000) / 1000) * 100, 12);
  });
  test("a fixed leverage product is open at exactly one leverage", () => {
    const degen = VENUES.find((v) => v.id === "nova-degen")!;
    expect(isOpenAt(degen, "BTC", 499)).toBe(false);
    expect(isOpenAt(degen, "BTC", 500)).toBe(true);
    expect(isOpenAt(degen, "BTC", 501)).toBe(false);
  });
});

describe("unavailableReason", () => {
  // Reading the minimum first printed "fixed at 1.1x" for a standard Gains
  // pair at 500x, where the real reason is its 200x cap.
  test("it names the bound that was actually crossed", () => {
    const at500 = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const reasons = new Map(
      at500.unavailable.map((r) => [r.venue.id, unavailableReason(r, 500)]),
    );
    expect(reasons.get("gains-std")).toBe("caps at 200x");
    expect(reasons.get("gmx")).toContain("bites below 200x");

    const at10 = computeCostModel({ side: "long", margin: 1000, leverage: 10, market: "BTC", move: 0.002 });
    const low = new Map(at10.unavailable.map((r) => [r.venue.id, unavailableReason(r, 10)]));
    expect(low.get("gains-degen")).toBe("starts at 500x");
    expect(low.get("nova-degen")).toBe("fixed at 500x");

    const at1000 = computeCostModel({ side: "long", margin: 1000, leverage: 1000, market: "BTC", move: 0.002 });
    const high = new Map(
      at1000.unavailable.map((r) => [r.venue.id, unavailableReason(r, 1000)]),
    );
    expect(high.get("nova-degen")).toBe("fixed at 500x");
    expect(high.get("edgex")).toBe("caps at 100x");
  });
});

describe("the crossover", () => {
  test("it does not move with the margin or the leverage, only the move", () => {
    const rival = VENUES.find((v) => v.id === "gains-degen")!;
    const direct = crossoverMove("BTC", () => 2 * feeLegFraction(rival, "BTC", 1_000));
    for (const margin of [10, 1000, 20_000]) {
      const model = computeCostModel({ side: "long", margin, leverage: 500, market: "BTC", move: 0.002 });
      expect(model.rival?.venue.id).toBe("gains-degen");
      expect(model.crossoverMove!).toBeCloseTo(direct, 12);
    }
  });

  test("one flip per rival the page can show, at the crossover", () => {
    const step = 1.002;
    for (const market of MARKETS) {
      for (let leverage = LEVERAGE_RANGE.min; leverage <= LEVERAGE_RANGE.max; leverage += 1) {
        const input = { side: "long", margin: 1000, leverage, market, move: 0.002 } as const;
        const model = computeCostModel(input);
        if (!model.rival || model.crossoverMove === null) continue;
        const rival = model.rival.venue;
        const crossing = model.crossoverMove;
        let flips = 0;
        let previous: string | null = null;
        for (let move = 1e-7; move < 0.05; move *= step) {
          const rivalShare = tradeCost(rival, { ...input, move }).roundTrip / model.notional;
          const cheaper = move * (1 - papertradeKeep(market, move)) < rivalShare ? "pt" : "rival";
          if (previous && cheaper !== previous) {
            flips += 1;
            expect(crossing).toBeGreaterThan(move / step);
            expect(crossing).toBeLessThanOrEqual(move);
          }
          previous = cheaper;
        }
        expect(flips).toBe(1);
      }
    }
  }, 15_000);

  test("the crossover is Papertrade's first crossing", () => {
    const cases = [
      ["BTC", 2.4],
      ["ETH", 2.7],
    ] as const;
    for (const [market, roundTripBps] of cases) {
      const roundTrip = roundTripBps * 1e-4;
      const crossing = crossoverMove(market, () => roundTrip);
      const cost = (move: number) => move * (1 - papertradeKeep(market, move));
      let costlierBelow = 0;
      for (let move = 1e-7; move < crossing * 0.999; move *= 1.001) {
        if (cost(move) >= roundTrip) costlierBelow += 1;
      }
      expect(costlierBelow).toBe(0);
      expect(cost(crossing)).toBeCloseTo(roundTrip, 9);
    }
  });

  test("at 300x Papertrade's rival is Aster Shield's flat fee", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 300, market: "BTC", move: 0.002 });
    expect(model.live.map((r) => r.venue.id).sort()).toEqual(
      ["aster-shield-flat", "aster-shield-profit", "moon", "papertrade"],
    );
    expect(model.rival?.venue.id).toBe("aster-shield-flat");
    expect(model.crossoverMove).not.toBeNull();
  });

  test("a short crosses where the rival's shrinking close meets the haircut", () => {
    const input = { side: "short", margin: 1000, leverage: 300, market: "BTC", move: 0.002 } as const;
    const short = computeCostModel(input);
    const long = computeCostModel({ ...input, side: "long" });
    const crossing = short.crossoverMove!;
    const rivalShare = tradeCost(short.rival!.venue, { ...input, move: crossing }).roundTrip / short.notional;
    expect(crossing * (1 - papertradeKeep("BTC", crossing))).toBeCloseTo(rivalShare, 12);
    expect(crossing).toBeLessThan(long.crossoverMove!);
  });
});

describe("computeCostModel", () => {
  test("Aster Shield takes 10% of the net gain or a flat fee", () => {
    const btc = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const row = (id: string) => btc.live.find((r) => r.venue.id === id);
    expect(row("aster-shield-profit")?.cost).toBeCloseTo(190.09, 6);
    expect(row("aster-shield-flat")?.cost).toBeCloseTo(400.4, 6);
    expect(row("aster-shield-flat")?.roomPct).toBeCloseTo(0.14, 9);
    const eth = computeCostModel({ side: "long", margin: 1000, leverage: 150, market: "ETH", move: 0.002 });
    const ethRow = eth.live.find((r) => r.venue.id === "aster-shield-profit");
    expect(ethRow?.roomPct).toBeCloseTo((0.7 / 150) * 100, 9);
  });

  test("the close follows the exit price off the oracle pools", () => {
    const costOf = (side: "long" | "short", id: string, leverage = 500) =>
      computeCostModel({ side, margin: 1000, leverage, market: "BTC", move: 0.02 }).live.find(
        (r) => r.venue.id === id,
      );
    const lighterLeg = (notional: number) =>
      (0.4395 + ((notional - 10_000) / 90_000) * (1.017 - 0.4395)) * 1e-4 * notional;
    expect(costOf("long", "lighter", 50)?.cost).toBeCloseTo(lighterLeg(50_000) + lighterLeg(51_000), 9);
    expect(costOf("short", "lighter", 50)?.cost).toBeCloseTo(lighterLeg(50_000) + lighterLeg(49_000), 9);
    expect(costOf("long", "aster-shield-flat")?.cost).toBeCloseTo(200 + 204, 9);
    expect(costOf("short", "aster-shield-flat")?.cost).toBeCloseTo(200 + 196, 9);
    expect(costOf("long", "aster-shield-flat")?.flatCost).toBeCloseTo(400, 9);
    expect(costOf("long", "nova-degen")?.cost).toBeCloseTo(200, 9);
    expect(costOf("short", "nova-degen")?.cost).toBeCloseTo(200, 9);
    for (const side of ["long", "short"] as const) {
      expect(costOf(side, "gains-degen")?.openLeg).toBeCloseTo(100, 9);
      expect(costOf(side, "gains-degen")?.closeLeg).toBeCloseTo(100, 9);
      const gmx = costOf(side, "gmx", 50)!;
      expect(gmx.openLeg).toBeGreaterThan(0);
      expect(gmx.closeLeg).toBeCloseTo(gmx.openLeg, 9);
    }
  });

  test("splits the cost into legs, gain fee and cap", () => {
    const rowOf = (id: string) =>
      computeCostModel({ side: "long", margin: 10_000, leverage: 500, market: "BTC", move: 0.02 }).live.find(
        (r) => r.venue.id === id,
      )!;
    const flat = rowOf("aster-shield-flat");
    expect(flat.openLeg).toBeCloseTo(2_000, 9);
    expect(flat.closeLeg).toBeCloseTo(2_040, 9);
    expect(flat.onGainUsd).toBe(0);
    expect(flat.overCapUsd).toBeCloseTo(15_960, 9);
    expect(flat.cost).toBeCloseTo(20_000, 9);
    const share = rowOf("aster-shield-profit");
    expect(share.openLeg).toBeCloseTo(500, 9);
    expect(share.closeLeg).toBeCloseTo(510, 9);
    expect(share.onGainUsd).toBeCloseTo(9_899, 9);
    expect(share.overCapUsd).toBeCloseTo(9_091, 9);
    expect(share.cost).toBeCloseTo(20_000, 9);
  });

  test("moon.com pays a winning bet its payout factor of the gain", () => {
    expect(moonKeep("BTC", 1_000_000, 0.001)).toBeCloseTo(0.48, 2);
    expect(moonKeep("BTC", 1_000_000, 0.002)).toBeCloseTo(0.61, 2);
    expect(moonKeep("ETH", 1_000_000, 0.005)).toBeCloseTo(0.73, 2);
    expect(moonKeep("BTC", 1_000_000, 2e-5)).toBe(0.25);
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 1000, market: "BTC", move: 0.002 });
    const moon = model.live.find((r) => r.venue.id === "moon");
    expect(moon?.cost).toBeCloseTo(10 + 2000 * (1 - moonKeep("BTC", 1_000_000, 0.002)), 6);
    expect(moon?.flatCost).toBeCloseTo(10, 6);
    expect(moon?.roomPct).toBeCloseTo(0.1, 9);
  });

  test("moon.com caps a bet's profit at $500,000", () => {
    const model = computeCostModel({ side: "long", margin: 1_000_000, leverage: 1000, market: "BTC", move: 0.02 });
    expect(model.live.find((r) => r.venue.id === "moon")?.net).toBeCloseTo(500_000, 6);
  });

  test("Aster Shield caps the profit and the position size", () => {
    const big = computeCostModel({ side: "long", margin: 10_000, leverage: 500, market: "BTC", move: 0.02 });
    const shield = big.live.find((r) => r.venue.id === "aster-shield-profit");
    expect(shield?.net).toBeCloseTo(80_000, 6);
    expect(shield?.cost).toBeCloseTo(big.rawGain - 80_000, 6);

    const over = computeCostModel({ side: "long", margin: 100_000, leverage: 500, market: "BTC", move: 0.002 });
    const refused = over.unavailable.find((r) => r.venue.id === "aster-shield-profit");
    expect(refused?.exceededCapUsd).toBe(8_000_000);
    expect(refused && unavailableReason(refused, 500)).toBe("takes positions up to $8,000,000");
    expect(over.live.some((r) => r.venue.id.startsWith("aster"))).toBe(false);

    const eth = computeCostModel({ side: "long", margin: 20_000, leverage: 300, market: "ETH", move: 0.002 });
    const ethRow = eth.unavailable.find((r) => r.venue.id === "aster-shield-flat");
    expect(ethRow?.exceededCapUsd).toBe(5_000_000);
  });

  test("Papertrade takes positions up to $10,000,000", () => {
    const at = (margin: number) =>
      computeCostModel({ side: "long", margin, leverage: 1000, market: "ETH", move: 0.002 });
    expect(at(10_000).live.some((r) => r.venue.id === "papertrade")).toBe(true);

    const refused = at(10_001).unavailable.find((r) => r.venue.id === "papertrade");
    expect(refused && unavailableReason(refused, 1000)).toBe("takes positions up to $10,000,000");
  });

  test("a gTrade fee floor sets the cost of a small position", () => {
    const cost = (margin: number, leverage: number, id: string) =>
      computeCostModel({ side: "long", margin, leverage, market: "BTC", move: 0.002 }).live.find(
        (r) => r.venue.id === id,
      )?.cost;
    expect(cost(1, 10, "gains-std")).toBeCloseTo(2 * (0.00035 * 285.715 + 0.00005 * 10), 9);
    expect(cost(4, 100, "nova-std")).toBeCloseTo(2 * 0.625, 9);
    expect(cost(1, 1000, "nova-1000")).toBeCloseTo(2 * 0.0001 * 1000, 9);
  });

  test("gTrade refuses a margin under five minimum fees", () => {
    const at = (margin: number, leverage: number) =>
      computeCostModel({ side: "long", margin, leverage, market: "BTC", move: 0.002 });
    const nova = at(3.12, 100).unavailable.find((r) => r.venue.id === "nova-std");
    expect(nova?.tooSmall).toBe(true);
    expect(nova && unavailableReason(nova, 100)).toBe("needs at least $3.125 of margin");
    expect(at(3.13, 100).live.some((r) => r.venue.id === "nova-std")).toBe(true);
    expect(at(4.99, 500).unavailable.find((r) => r.venue.id === "nova-degen")?.tooSmall).toBe(true);
    expect(at(5, 500).live.some((r) => r.venue.id === "nova-degen")).toBe(true);
    expect(at(1, 500).live.some((r) => r.venue.id === "gains-degen")).toBe(true);
  });

  test("every open row has room before liquidation, at any margin", () => {
    for (const market of MARKETS) {
      for (const margin of [1, 1.5, 2, 3, 5, 10, 1000, 1e9]) {
        for (const leverage of [1, 2, 10, 25, 60, 100, 200, 300, 500, 700, 1000]) {
          const model = computeCostModel({ side: "long", margin, leverage, market, move: 0.002 });
          for (const row of model.live) {
            expect(row.roomPct, `${row.venue.id} at $${margin}, ${leverage}x`).not.toBeNull();
          }
        }
      }
    }
  });

  test("a position under a venue's minimum is too small to open", () => {
    const aster = computeCostModel({ side: "long", margin: 4, leverage: 100, market: "BTC", move: 0.002 });
    const shield = aster.unavailable.find((r) => r.venue.id === "aster-shield-flat");
    expect(shield?.tooSmall).toBe(true);
    expect(shield && unavailableReason(shield, 100)).toBe("needs at least $5 of margin");
    const hl = computeCostModel({ side: "long", margin: 1, leverage: 5, market: "BTC", move: 0.002 });
    const row = hl.unavailable.find((r) => r.venue.id === "hyperliquid");
    expect(row && unavailableReason(row, 5)).toBe("needs a position of at least $10");
    const open = computeCostModel({ side: "long", margin: 2, leverage: 5, market: "BTC", move: 0.002 });
    expect(open.live.some((r) => r.venue.id === "hyperliquid")).toBe(true);
    expect(open.unavailable.some((r) => r.venue.id === "gains-degen" && r.tooSmall)).toBe(false);
  });

  test("Papertrade needs $10 of margin and a $500 position to open", () => {
    const reasonAt = (margin: number, leverage: number) => {
      const model = computeCostModel({ side: "long", margin, leverage, market: "BTC", move: 0.002 });
      const row = model.unavailable.find((r) => r.venue.id === "papertrade");
      return row ? unavailableReason(row, leverage) : "open";
    };
    expect(reasonAt(9, 100)).toBe("needs at least $10 of margin");
    expect(reasonAt(20, 10)).toBe("needs a position of at least $500");
    expect(reasonAt(10, 50)).toBe("open");
  });

  test("a GMX round trip pays one fee of each tier", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 10, market: "BTC", move: 0.002 });
    const gmx = model.live.find((r) => r.venue.id === "gmx")!;
    expect(gmx.flatCost).toBeCloseTo(10, 9);
  });

  // Checked against the figures the Python harness produced off chain.
  test("the reference position reproduces the measured values", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 0.002 });
    const degen = model.live.find((r) => r.venue.id === "gains-degen")!;
    const papertrade = model.live.find((r) => r.venue.id === "papertrade")!;

    expect(degen.cost).toBeCloseTo(200, 6);
    expect(degen.flatCost).toBeCloseTo(200, 6);
    expect(degen.roomPct!).toBeCloseTo(0.12, 6);
    expect(papertrade.roomPct!).toBeCloseTo(0.1524, 4);
    expect(papertrade.flatCost).toBe(0);
  });

  test("the sort is cheapest first and the two sets partition the venues", () => {
    for (const market of MARKETS) {
      for (const leverage of [1, 10, 40, 50, 200, 300, 500, 1000]) {
        const model = computeCostModel({ side: "long", margin: 1000, leverage, market, move: 0.002 });
        const listed = VENUES.filter((v) => maxLeverageOn(v, market) !== null);
        expect(model.live.length + model.unavailable.length).toBe(listed.length);
        for (let i = 1; i < model.live.length; i += 1) {
          expect(model.live[i].cost).toBeGreaterThanOrEqual(model.live[i - 1].cost - 1e-9);
        }
        expect(model.cheapest).toBe(model.live[0] ?? null);
        if (model.live.length <= 1) expect(model.dearest).toBeNull();
      }
    }
  });

  test("at the slider's minimum nothing is profitable at 50x", () => {
    const atFloor = MOVE_RANGE.min / 100_000;
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 50, market: "BTC", move: atFloor });
    expect(model.anyProfitable).toBe(false);
    expect(model.cheapest!.net).toBeLessThanOrEqual(0);
    expect(model.live.some((r) => r.shareOfGain > 1)).toBe(true);
  });

  test("a sub-deadband win on Papertrade nets zero rather than a negative", () => {
    const model = computeCostModel({ side: "long", margin: 1000, leverage: 500, market: "BTC", move: 1e-6 });
    const papertrade = model.live.find((r) => r.venue.id === "papertrade")!;
    expect(papertrade.net).toBe(0);
    expect(papertrade.cost).toBeCloseTo(model.rawGain, 12);
  });

  test("no figure reaches NaN or Infinity at the edges of the accepted inputs", () => {
    const corners = [
      { margin: 1, leverage: LEVERAGE_RANGE.min },
      { margin: 1, leverage: LEVERAGE_RANGE.max },
      { margin: 1e9, leverage: LEVERAGE_RANGE.min },
      { margin: 1e9, leverage: LEVERAGE_RANGE.max },
    ];
    for (const market of MARKETS) {
      for (const { margin, leverage } of corners) {
        for (const move of [1e-5, 0.02]) {
          const model = computeCostModel({ side: "long", margin, leverage, market, move });
          for (const row of [...model.live, ...model.unavailable]) {
            for (const n of [row.cost, row.net, row.shareOfGain, row.equityLeftPct, row.flatCost]) {
              expect(Number.isFinite(n)).toBe(true);
            }
            if (row.roomPct !== null) expect(Number.isFinite(row.roomPct)).toBe(true);
          }
        }
      }
    }
  });
});

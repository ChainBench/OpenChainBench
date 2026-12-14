import { describe, expect, test } from "bun:test";
import type { PerpMarketsSnapshot } from "@/lib/perp-markets/snapshot-schema";
import { buildFundingArbScreen, type TradingCost } from "./funding-arb";
import { legsPublishOi } from "./funding-arb-legs";
import { annualisedPct, funding8hPct } from "./funding";

const NOW = new Date("2026-12-08T12:00:00Z");
const FRESH = "2026-12-08T11:59:30Z";

type Venue = PerpMarketsSnapshot["venues"][number];
type Market = PerpMarketsSnapshot["markets"][number];

function venue(
  name: string,
  kind: Venue["kind"],
  over: Partial<Venue> = {},
): Venue {
  return { venue: name, kind, stale: false, asOf: FRESH, ...over };
}

function market(
  name: string,
  symbol: string,
  rate: number,
  intervalHours = 8,
): Market {
  return {
    venue: name,
    symbol,
    venueSymbol: `${symbol}USDT`,
    unitsPerContract: 1,
    markUsd: 100,
    funding: { rate, intervalHours },
  };
}

function pool(
  name: string,
  venueSymbol: string,
  carry?: { longRate: number; shortRate: number },
  openInterestSplit = { longUsd: 100_000, shortUsd: 100_000 },
): Market {
  return {
    venue: name,
    symbol: "BTC",
    venueSymbol,
    unitsPerContract: 1,
    markUsd: 100,
    openInterestSplit,
    ...(carry ? { carry: { intervalHours: 1, ...carry } } : {}),
  };
}

function screen(
  venues: Venue[],
  markets: Market[],
  costs: TradingCost[] = [],
) {
  const snapshot: PerpMarketsSnapshot = {
    version: 1,
    generatedAt: FRESH,
    venues,
    markets,
  };
  return buildFundingArbScreen({ snapshot, costs, now: NOW });
}

describe("funding normalisation", () => {
  test.each([
    [1, 0.0001, 0.08, 87.6],
    [4, 0.0001, 0.02, 21.9],
    [8, 0.0001, 0.01, 10.95],
  ])("%ih interval", (intervalHours, rate, per8h, apr) => {
    expect(funding8hPct({ rate, intervalHours })).toBeCloseTo(per8h, 10);
    expect(annualisedPct({ rate, intervalHours })).toBeCloseTo(apr, 10);
  });
});

describe("funding arbitrage pairing", () => {
  const venues = [venue("a", "cex"), venue("b", "dex"), venue("c", "cex")];

  test("long the lowest, short the highest, ties by venue", () => {
    const { rows } = screen(venues, [
      market("c", "BTC", 0.0001),
      market("b", "BTC", 0.0003),
      market("a", "BTC", 0.0001),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].long.venue).toBe("a");
    expect(rows[0].short.venue).toBe("b");
    expect(rows[0].pairType).toBe("cex-dex");
    expect(rows[0].grossAprPct).toBeCloseTo(21.9, 10);
    expect(rows[0].quotes.map((q) => q.venue)).toEqual(["a", "c", "b"]);
  });

  test("equal funding everywhere still pairs two venues", () => {
    const { rows } = screen(venues, [
      market("c", "ETH", 0.0001),
      market("a", "ETH", 0.0001),
    ]);
    expect([rows[0].long.venue, rows[0].short.venue]).toEqual(["a", "c"]);
    expect(rows[0].pairType).toBe("cex-cex");
    expect(rows[0].grossAprPct).toBe(0);
  });

  test("a symbol on one venue is not an opportunity", () => {
    const { rows } = screen(venues, [
      market("a", "SOL", 0.0001),
      market("a", "BTC", 0.0001),
      market("b", "BTC", -0.0001),
    ]);
    expect(rows.map((r) => r.symbol)).toEqual(["BTC"]);
  });

  test("a stale venue is left out", () => {
    const { rows, venues: coverage } = screen(
      [
        venue("a", "cex"),
        venue("b", "dex", { stale: true }),
        venue("c", "cex", { asOf: "2026-12-08T11:50:00Z" }),
        venue("d", "dex"),
      ],
      [
        market("a", "BTC", 0.0001),
        market("b", "BTC", 0.01),
        market("c", "BTC", 0.02),
        market("d", "BTC", 0.0002),
      ],
    );
    expect(rows[0].quotes.map((q) => q.venue)).toEqual(["a", "d"]);
    expect(coverage.filter((v) => v.stale).map((v) => v.venue)).toEqual([
      "b",
      "c",
    ]);
  });

  test("a venue is fresh up to three minutes after its last read", () => {
    const { rows, venues: coverage } = screen(
      [
        venue("a", "cex", { asOf: "2026-12-08T11:56:59Z" }),
        venue("b", "dex", { asOf: "2026-12-08T11:57:01Z" }),
        venue("c", "cex", { asOf: undefined }),
        venue("d", "dex"),
      ],
      ["a", "b", "c", "d"].map((v) => market(v, "BTC", 0.0001)),
    );
    expect(rows[0].quotes.map((q) => q.venue)).toEqual(["b", "d"]);
    expect(coverage.filter((v) => v.stale).map((v) => v.venue)).toEqual([
      "a",
      "c",
    ]);
  });
});

describe("liquidity floor", () => {
  const venues = [venue("a", "cex"), venue("b", "dex"), venue("c", "cex")];
  const withOi = (m: Market, openInterestUsd: number): Market => ({
    ...m,
    openInterestUsd,
  });

  test("an order-book leg under ten times the notional is left out", () => {
    const { rows } = screen(venues, [
      withOi(market("a", "BTC", -0.01), 99_999),
      withOi(market("b", "BTC", 0.0003), 100_000),
      withOi(market("c", "BTC", 0.0001), 5_000_000),
    ]);
    expect(rows[0].quotes.map((q) => q.venue)).toEqual(["c", "b"]);
  });

  test("a leg without published OI stays but never heads the screen", () => {
    const { rows } = screen(venues, [
      market("a", "ETH", -0.01),
      withOi(market("b", "ETH", 0.0003), 100_000),
      withOi(market("a", "BTC", 0.0001), 100_000),
      withOi(market("b", "BTC", 0.0003), 100_000),
    ]);
    expect(rows.map((r) => r.symbol)).toEqual(["ETH", "BTC"]);
    expect(rows.map(legsPublishOi)).toEqual([false, true]);
  });
});

describe("net carry", () => {
  const venues = [venue("a", "cex"), venue("b", "dex")];
  const markets = [market("a", "BTC", 0.0001), market("b", "BTC", 0.0003)];

  test("both legs measured: round trip amortised over the horizon", () => {
    const { rows } = screen(venues, markets, [
      { venue: "a", symbol: "BTC", allInBps: 5 },
      { venue: "b", symbol: "BTC", allInBps: 0 },
    ]);
    expect(rows[0].roundTripBps).toBe(10);
    expect(rows[0].netAprPct).toBeCloseTo(21.9 - (0.1 * 365) / 7, 10);
  });

  test("one leg unmeasured: no net figure, not a zero cost", () => {
    const { rows } = screen(venues, markets, [
      { venue: "a", symbol: "BTC", allInBps: 5 },
      { venue: "b", symbol: "ETH", allInBps: 5 },
    ]);
    expect(rows[0].netAprPct).toBeUndefined();
    expect(rows[0].roundTripBps).toBeUndefined();
    const unmeasured = rows[0].quotes.find((q) => q.venue === "b");
    expect(unmeasured?.costBps).toBeUndefined();
  });
});

describe("pool venues", () => {
  const venues = [venue("a", "cex"), venue("p", "dex")];

  test("each side holds at its own carry rate", () => {
    const { rows } = screen(venues, [
      market("a", "BTC", 0.0001),
      pool("p", "BTC/USD", { longRate: 0.00002, shortRate: -0.00004 }),
    ]);
    const quote = rows[0].quotes.find((q) => q.venue === "p");
    expect(quote?.basis).toBe("carry");
    expect(quote?.longAprPct).toBeCloseTo(17.52, 10);
    expect(quote?.shortAprPct).toBeCloseTo(-35.04, 10);
    expect([rows[0].long.venue, rows[0].short.venue]).toEqual(["a", "p"]);
    expect(rows[0].grossAprPct).toBeCloseTo(35.04 - 10.95, 10);
  });

  test("a pool market without carry is left out", () => {
    const { rows } = screen(venues, [
      market("a", "BTC", 0.0001),
      pool("p", "BTC/USD"),
    ]);
    expect(rows).toEqual([]);
  });

  test("a pool side under ten times the notional is left out", () => {
    const thin = { longUsd: 99_999, shortUsd: 5_000_000 };
    const { rows } = screen(venues, [
      market("a", "BTC", 0.0001),
      pool("p", "BTC/USD", { longRate: -0.05, shortRate: 0.0001 }, thin),
    ]);
    expect(rows).toEqual([]);
  });

  test("two markets of one venue never form a pair", () => {
    const { rows } = screen(venues, [
      market("a", "BTC", 0),
      pool("p", "BTC/USD [A]", { longRate: -0.001, shortRate: 0.001 }),
      pool("p", "BTC/USD [B]", { longRate: 0.001, shortRate: -0.001 }),
    ]);
    expect(rows[0].venueCount).toBe(2);
    expect(rows[0].long).toEqual({ venue: "p", venueSymbol: "BTC/USD [A]" });
    expect(rows[0].short.venue).toBe("a");
    expect(rows[0].quotes).toHaveLength(3);
  });
});

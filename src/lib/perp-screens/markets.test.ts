import { describe, expect, test } from "bun:test";
import type { PerpMarketsSnapshot } from "@/lib/perp-markets/snapshot-schema";
import { buildMarketsExplorer, isIndexedMarket } from "./markets";

const NOW = new Date("2026-12-08T12:00:00Z");
const FRESH = "2026-12-08T11:59:30Z";
const OLD = "2026-12-08T11:50:00Z";

type Venue = PerpMarketsSnapshot["venues"][number];
type Market = PerpMarketsSnapshot["markets"][number];

function venue(name: string, kind: Venue["kind"], asOf = FRESH): Venue {
  return { venue: name, kind, stale: false, asOf };
}

function market(name: string, over: Partial<Market> = {}): Market {
  return {
    venue: name,
    symbol: "BTC",
    venueSymbol: "BTCUSDT",
    unitsPerContract: 1,
    markUsd: 100,
    ...over,
  };
}

function explore(venues: Venue[], markets: Market[]) {
  const snapshot: PerpMarketsSnapshot = {
    version: 1,
    generatedAt: FRESH,
    venues,
    markets,
  };
  return buildMarketsExplorer({ snapshot, now: NOW });
}

function summaryOf(venues: Venue[], markets: Market[], symbol = "BTC") {
  const found = explore(venues, markets).index.markets.find(
    (m) => m.symbol === symbol,
  );
  if (!found) throw new Error(`${symbol} not listed`);
  return found;
}

const split = (longUsd: number, shortUsd: number) => ({
  openInterestSplit: { longUsd, shortUsd },
});

describe("open interest and volume totals", () => {
  test("a pool counts half its long plus short; a venue without OI is missing", () => {
    const s = summaryOf(
      [venue("a", "cex"), venue("binance", "cex"), venue("gmx", "dex")],
      [
        market("a", { openInterestUsd: 100, volume24hUsd: 7 }),
        market("binance", { volume24hUsd: 5 }),
        market("gmx", { venueSymbol: "BTC/USD [BTC-USDC]", ...split(30, 10) }),
        market("gmx", { venueSymbol: "BTC/USD [BTC-BTC]", ...split(4, 0) }),
      ],
    );

    expect(s.venues).toEqual(["a", "binance", "gmx"]);
    expect([s.cexCount, s.dexCount]).toEqual([2, 1]);
    expect(s.openInterest).toEqual({ usd: 122, venueCount: 2 });
    expect(s.volume24h).toEqual({ usd: 12, venueCount: 2 });
  });

  test("no venue publishing OI leaves the total absent, not zero", () => {
    const s = summaryOf([venue("binance", "cex")], [market("binance")]);

    expect(s.openInterest).toBeUndefined();
    expect(s.volume24h).toBeUndefined();
  });
});

describe("funding range", () => {
  test("rates normalised to 8h across intervals; pool carry left out", () => {
    const s = summaryOf(
      [venue("hourly", "dex"), venue("eight", "cex"), venue("pool", "dex")],
      [
        market("hourly", { funding: { rate: 0.0001, intervalHours: 1 } }),
        market("eight", { funding: { rate: 0.0002, intervalHours: 8 } }),
        market("pool", {
          carry: { intervalHours: 1, longRate: 0.01, shortRate: -0.01 },
        }),
      ],
    );

    expect(s.funding?.low8hPct).toBeCloseTo(0.02, 10);
    expect(s.funding?.high8hPct).toBeCloseTo(0.08, 10);
    expect(s.funding?.lowAprPct).toBeCloseTo(21.9, 10);
    expect(s.funding?.highAprPct).toBeCloseTo(87.6, 10);
    expect(s.funding?.venueCount).toBe(2);
  });

  test("the detail keeps each pool side's carry as an APR", () => {
    const { details } = explore(
      [venue("pool", "dex")],
      [
        market("pool", {
          carry: { intervalHours: 1, longRate: 0.0001, shortRate: -0.00005 },
        }),
      ],
    );

    const carry = details[0].markets[0].carry;
    expect(carry?.longAprPct).toBeCloseTo(87.6, 10);
    expect(carry?.shortAprPct).toBeCloseTo(-43.8, 10);
    expect(details[0].summary.funding).toBeUndefined();
  });
});

describe("price and book", () => {
  test("median mark and the tightest spread with its venue", () => {
    const book = (bidUsd: number, askUsd: number) => ({
      book: { bidUsd, askUsd },
    });
    const s = summaryOf(
      [venue("a", "cex"), venue("b", "dex"), venue("c", "dex")],
      [
        market("a", { markUsd: 100, ...book(99.9, 100.1) }),
        market("b", { markUsd: 300, ...book(99.99, 100.01) }),
        market("c", { markUsd: 102 }),
      ],
    );

    expect(s.markUsd).toBe(102);
    expect(s.tightestSpread?.venue).toBe("b");
    expect(s.tightestSpread?.bps).toBeCloseTo(2, 6);
  });

  test("an even venue count takes the mean of the two middle marks", () => {
    const s = summaryOf(
      [venue("a", "cex"), venue("b", "dex"), venue("c", "dex"), venue("d", "cex")],
      [
        market("a", { markUsd: 100 }),
        market("b", { markUsd: 300 }),
        market("c", { markUsd: 104 }),
        market("d", { markUsd: 90 }),
      ],
    );

    expect(s.markUsd).toBe(102);
  });
});

describe("venue freshness", () => {
  test("a stale venue is left out of totals and flagged in the detail", () => {
    const { index, details } = explore(
      [venue("fresh", "cex"), venue("late", "dex", OLD)],
      [
        market("fresh", { openInterestUsd: 10 }),
        market("late", { openInterestUsd: 1_000 }),
      ],
    );

    const btc = index.markets[0];
    expect(btc.venues).toEqual(["fresh"]);
    expect(btc.openInterest).toEqual({ usd: 10, venueCount: 1 });
    expect(index.venues.find((v) => v.venue === "late")?.stale).toBe(true);
    const flags = details[0].markets.map((m) => [m.venue, m.stale]);
    expect(flags).toEqual([
      ["fresh", false],
      ["late", true],
    ]);
  });

  test("a symbol listed only on stale venues is not listed", () => {
    const { index, details } = explore(
      [venue("fresh", "cex"), venue("late", "dex", OLD)],
      [market("fresh"), market("late", { symbol: "ETH" })],
    );

    expect(index.markets.map((m) => m.symbol)).toEqual(["BTC"]);
    expect(details.map((d) => d.summary.slug)).toEqual(["btc"]);
  });
});

describe("venue names", () => {
  test("a venue name that does not start with the symbol is an alias", () => {
    const s = summaryOf(
      [venue("hl", "dex"), venue("bn", "cex"), venue("by", "cex")],
      [
        market("hl", { symbol: "PEPE", venueSymbol: "kPEPE" }),
        market("bn", { symbol: "PEPE", venueSymbol: "1000PEPEUSDT" }),
        market("by", { symbol: "PEPE", venueSymbol: "PEPEUSDT" }),
      ],
      "PEPE",
    );

    expect(s.aliases).toEqual(["1000pepeusdt", "kpepe"]);
    expect(summaryOf([venue("by", "cex")], [market("by")]).aliases).toBeUndefined();
  });
});

describe("indexing", () => {
  test("a symbol on one venue is not indexed, two venues are", () => {
    const venues = [venue("a", "cex"), venue("b", "dex")];
    const one = summaryOf(venues, [market("a")]);
    const two = summaryOf(venues, [market("a"), market("b")]);

    expect(isIndexedMarket(one)).toBe(false);
    expect(isIndexedMarket(two)).toBe(true);
  });
});

import { describe, expect, test } from "bun:test";
import { snapshotSchema } from "@/lib/perp-markets/snapshot-schema";
import frame from "./testdata/oi-skew-frame.json";
import { VENUE_STALE_AFTER_MS } from "./funding-arb";
import { buildOiSkewScreen, type OiSkewRow } from "./oi-skew";
import { oiSkewReading } from "./oi-skew-reading";

const snapshot = snapshotSchema.parse(frame);
const NOW = new Date("2026-12-08T12:41:10Z");

function screenAt(now: Date, venues = snapshot.venues) {
  return buildOiSkewScreen({ snapshot: { ...snapshot, venues }, now });
}

function withVenue(venue: string, over: { stale?: boolean; asOf?: string }) {
  return snapshot.venues.map((v) =>
    v.venue === venue ? { ...v, ...over } : v,
  );
}

describe("open interest skew on a live frame", () => {
  const screen = screenAt(NOW);
  const row = (venue: string, venueSymbol: string) =>
    screen.rows.find((r) => r.venue === venue && r.venueSymbol === venueSymbol);

  test("largest skew first either way, thin markets counted", () => {
    expect(screen.rows.map((r) => `${r.venue} ${r.venueSymbol}`)).toEqual([
      "jupiter SOL",
      "gmx SOL/USD [SOL-USDC]",
      "gmx ETH/USD [WETH-WETH]",
      "gmx BTC/USD [BTC-BTC]",
      "gmx DOGE/USD [DOGE-USDC]",
    ]);
    expect(screen.thinMarkets).toBe(2);
    expect(screen.minSideUsd).toBe(100_000);
  });

  test("on GMX the crowded side pays and the other side is paid", () => {
    const eth = row("gmx", "ETH/USD [WETH-WETH]");
    expect(eth?.longShare).toBeCloseTo(0.698, 3);
    expect(eth?.skew).toBeCloseTo(0.396, 3);
    expect(eth?.carry?.longAprPct).toBeCloseTo(23.29, 2);
    expect(eth?.carry?.shortAprPct).toBeCloseTo(-34.96, 2);
    expect(eth?.carry?.paid).toBe("short");

    const btc = row("gmx", "BTC/USD [BTC-BTC]");
    expect(btc?.skew).toBeCloseTo(-0.381, 3);
    expect(btc?.carry?.paid).toBe("long");
    expect(btc && oiSkewReading(btc, "GMX")).toBe(
      "Shorts hold 69% of BTC open interest on GMX; " +
        "longs are paid 37.5% a year to hold and shorts pay 26.5%.",
    );
  });

  test("a side at a zero rate holds for free", () => {
    const sol = row("gmx", "SOL/USD [SOL-USDC]");
    expect(sol?.carry?.paid).toBe("long");
    expect(sol && oiSkewReading(sol, "GMX")).toBe(
      "Shorts hold 75% of SOL open interest on GMX; " +
        "longs are paid 17.5% a year to hold and shorts hold for free.",
    );
  });

  test("both sides paid when both rates are negative", () => {
    const doge = row("gmx", "DOGE/USD [DOGE-USDC]");
    expect(doge?.carry?.paid).toBe("both");
    expect(doge && oiSkewReading(doge, "GMX")).toBe(
      "Longs hold 51% of DOGE open interest on GMX; " +
        "both sides are paid to hold: longs 0.88% a year, shorts 2.63%.",
    );
  });

  test("on Jupiter both sides pay a borrow fee", () => {
    const sol = row("jupiter", "SOL");
    expect(sol && oiSkewReading(sol, "Jupiter Perps")).toBe(
      "Longs hold 82% of SOL open interest on Jupiter Perps; " +
        "both sides pay to hold: longs 12.3% a year, shorts 4.38%.",
    );
  });

  test("order books grouped by who pays funding", () => {
    const names = Object.fromEntries(
      screen.fundingBySymbol.map((f) => [
        f.symbol,
        [f.longsPay, f.shortsPay, f.nobodyPays].map((q) =>
          q.map((v) => v.venue),
        ),
      ]),
    );
    expect(names).toEqual({
      BTC: [["hyperliquid"], ["binance"], []],
      DOGE: [[], [], ["bybit"]],
      ETH: [["binance", "bybit", "hyperliquid", "okx"], [], []],
      SOL: [["binance", "hyperliquid"], [], []],
    });
    const eth = screen.fundingBySymbol.find((f) => f.symbol === "ETH");
    expect(eth?.longsPay[2].aprPct).toBeCloseTo(10.95, 10);
  });
});

function gmxBtcRow(over: Partial<OiSkewRow>): OiSkewRow {
  return {
    symbol: "BTC",
    venue: "gmx",
    venueSymbol: "BTC/USD [BTC-USDC]",
    longUsd: 5_690_130,
    shortUsd: 5_646_425,
    longShare: 0.501928,
    skew: 0.003855,
    ...over,
  };
}

test("a split that rounds to 50% reads as even", () => {
  expect(oiSkewReading(gmxBtcRow({}), "GMX")).toBe(
    "Longs and shorts hold an equal share of BTC open interest on GMX; " +
      "no holding rate is available for this market.",
  );
});

test.each([
  [12.3, 0, "longs pay 12.3% a year to hold and shorts hold for free"],
  [0, 0, "both sides hold for free"],
])("long %p, short %p: %s", (longAprPct, shortAprPct, clause) => {
  const paid = "neither" as const;
  const carry = { intervalHours: 1, longAprPct, shortAprPct, paid };
  expect(oiSkewReading(gmxBtcRow({ carry }), "GMX")).toEndWith(`; ${clause}.`);
});

describe("venue freshness", () => {
  test("a stale pool venue drops out of the rows and the thin count", () => {
    const screen = screenAt(NOW, withVenue("gmx", { stale: true }));
    expect(screen.rows.map((r) => r.venue)).toEqual(["jupiter"]);
    expect(screen.fundingBySymbol.map((f) => f.symbol)).toEqual(["SOL"]);
    const gainsStale = screenAt(NOW, withVenue("gains", { stale: true }));
    expect(gainsStale.thinMarkets).toBe(0);
  });

  test("a pool venue read too long ago drops out", () => {
    const at = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
    const late = withVenue("gmx", { asOf: at(VENUE_STALE_AFTER_MS + 1_000) });
    const onTime = withVenue("gmx", { asOf: at(VENUE_STALE_AFTER_MS - 1_000) });
    expect(screenAt(NOW, late).rows.map((r) => r.venue)).toEqual(["jupiter"]);
    expect(screenAt(NOW, onTime).rows).toHaveLength(5);
  });

  test("a stale order book drops out of the funding groups", () => {
    const screen = screenAt(NOW, withVenue("binance", { stale: true }));
    const btc = screen.fundingBySymbol[0];
    expect(btc.shortsPay).toEqual([]);
    expect(btc.longsPay.map((q) => q.venue)).toEqual(["hyperliquid"]);
  });
});

import { describe, expect, test } from "bun:test";
import { snapshotSchema } from "@/lib/perp-markets/snapshot-schema";
import frame from "./testdata/oi-skew-frame.json";
import { buildOiSkewScreen } from "./oi-skew";
import { oiSkewReading } from "./oi-skew-reading";

const snapshot = snapshotSchema.parse(frame);
const NOW = new Date("2026-12-08T12:41:10Z");

function screenAt(now: Date, venues = snapshot.venues) {
  return buildOiSkewScreen({ snapshot: { ...snapshot, venues }, now });
}

describe("open interest skew on a live frame", () => {
  const screen = screenAt(NOW);
  const row = (venue: string, venueSymbol: string) =>
    screen.rows.find((r) => r.venue === venue && r.venueSymbol === venueSymbol);

  test("most lopsided first, thin pool markets left out and counted", () => {
    expect(screen.rows.map((r) => `${r.venue} ${r.venueSymbol}`)).toEqual([
      "jupiter SOL",
      "gmx ETH/USD [WETH-WETH]",
      "gmx BTC/USD [BTC-BTC]",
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
        [f.longsPay, f.shortsPay].map((q) => q.map((v) => v.venue)),
      ]),
    );
    expect(names).toEqual({
      BTC: [["hyperliquid"], ["binance"]],
      ETH: [["binance", "bybit", "hyperliquid", "okx"], []],
      SOL: [["binance", "hyperliquid"], []],
    });
    const hlEth = screen.fundingBySymbol[1].longsPay[2];
    expect(hlEth.aprPct).toBeCloseTo(10.95, 10);
  });
});

test("a split that rounds to 50% reads as even", () => {
  const gmxBtc = {
    symbol: "BTC",
    venue: "gmx",
    venueSymbol: "BTC/USD [BTC-USDC]",
    longUsd: 5_690_130,
    shortUsd: 5_646_425,
    longShare: 0.501928,
    skew: 0.003855,
  };
  expect(oiSkewReading(gmxBtc, "GMX")).toBe(
    "Longs and shorts hold an equal share of BTC open interest on GMX; " +
      "no holding rate is available for this market.",
  );
});

describe("venue freshness", () => {
  test("a stale pool venue drops out of the rows", () => {
    const venues = snapshot.venues.map((v) =>
      v.venue === "gmx" ? { ...v, stale: true } : v,
    );
    const screen = screenAt(NOW, venues);
    expect(screen.rows.map((r) => r.venue)).toEqual(["jupiter"]);
    expect(screen.fundingBySymbol.map((f) => f.symbol)).toEqual(["SOL"]);
  });

  test("a stale order book drops out of the funding groups", () => {
    const venues = snapshot.venues.map((v) =>
      v.venue === "binance" ? { ...v, stale: true } : v,
    );
    const btc = screenAt(NOW, venues).fundingBySymbol[0];
    expect(btc.shortsPay).toEqual([]);
    expect(btc.longsPay.map((q) => q.venue)).toEqual(["hyperliquid"]);
  });
});

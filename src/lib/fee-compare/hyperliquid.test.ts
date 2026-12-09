import { describe, expect, test } from "bun:test";
import { type HlListing, resolveHlMarket } from "./hyperliquid";

function listing(dex: string | null, ticker: string, volume: number) {
  return {
    dex,
    symbol: dex === null ? ticker : `${dex}:${ticker}`,
    volume,
    feeMultiplier: dex === null ? 1 : 0.2,
  } satisfies HlListing;
}

const listings = [
  listing(null, "BTC", 100),
  listing("hyna", "BTC", 5_000),
  listing("io", "NVDA", 300),
  listing("xyz", "NVDA", 5_000),
];

describe("resolveHlMarket", () => {
  test.each([
    ["BTC", "BTC"],
    ["NVDA", "xyz:NVDA"],
    ["TSLA", undefined],
  ] as const)("%s resolves to %s", (market, symbol) => {
    expect(resolveHlMarket(market, listings)?.symbol).toBe(symbol);
  });

  test.each([
    ["NVDA", "io:NVDA"],
    ["BTC", "BTC"],
  ] as const)("with io first, %s resolves to %s", (market, symbol) => {
    expect(resolveHlMarket(market, listings, "io")?.symbol).toBe(symbol);
  });
});

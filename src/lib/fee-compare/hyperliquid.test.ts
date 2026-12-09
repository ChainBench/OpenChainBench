import { describe, expect, test } from "bun:test";
import { HlDexUnreadableError, type HlListing, resolveHlMarket } from "./hyperliquid";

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
const allRead = { listings, failedDexes: [] };
const kmUnread = { listings, failedDexes: ["km"] };

describe("resolveHlMarket", () => {
  test.each([
    ["BTC", "BTC"],
    ["NVDA", "xyz:NVDA"],
    ["TSLA", undefined],
  ] as const)("%s resolves to %s", (market, symbol) => {
    expect(resolveHlMarket(market, allRead)?.symbol).toBe(symbol);
  });

  test("an unread dex does not hide the native market", () => {
    expect(resolveHlMarket("BTC", kmUnread)?.symbol).toBe("BTC");
  });

  test("an unread dex refuses to name the busiest HIP-3 market", () => {
    expect(() => resolveHlMarket("NVDA", kmUnread)).toThrow(HlDexUnreadableError);
  });

  test.each([
    ["NVDA", "io:NVDA"],
    ["BTC", "BTC"],
  ] as const)("with io first, %s resolves to %s", (market, symbol) => {
    expect(resolveHlMarket(market, allRead, "io")?.symbol).toBe(symbol);
  });

  test("with io unread, no market is named", () => {
    const ioUnread = { listings, failedDexes: ["io"] };
    expect(() => resolveHlMarket("BTC", ioUnread, "io")).toThrow(HlDexUnreadableError);
  });
});

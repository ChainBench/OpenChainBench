import { expect, test } from "bun:test";
import type { MarketSummary } from "@/lib/perp-screens/markets";
import { matchesMarketFilters } from "./perp-markets-filters";

const pepe: MarketSummary = {
  symbol: "PEPE",
  slug: "pepe",
  venues: ["binance", "hyperliquid"],
  aliases: ["1000pepeusdt", "kpepe"],
  cexCount: 1,
  dexCount: 1,
  markUsd: 0.0000037,
};

test("the symbol search finds a coin by a venue's own name for it", () => {
  const found = (query: string) =>
    matchesMarketFilters(pepe, { query, venue: "all", mix: "all" });

  expect(["pepe", "kPEPE", " 1000pepe ", "btc"].map(found)).toEqual([
    true,
    true,
    true,
    false,
  ]);
});

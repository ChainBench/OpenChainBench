import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fetchPerpMarketsExplorerFresh } from "@/lib/perp-markets-explorer";

const NOW = new Date("2026-12-08T11:06:00Z");
const golden = readFileSync(
  path.resolve(
    __dirname,
    "../../harnesses/perp-markets/testdata/snapshot.golden.json",
  ),
  "utf8",
);

let server: ReturnType<typeof Bun.serve>;
const previousUrl = process.env.PERP_MARKETS_SNAPSHOT_URL;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(golden, {
        headers: { "content-type": "application/json" },
      }),
  });
  process.env.PERP_MARKETS_SNAPSHOT_URL = `http://127.0.0.1:${server.port}/snapshot.json`;
});

afterAll(() => {
  server.stop(true);
  process.env.PERP_MARKETS_SNAPSHOT_URL = previousUrl;
});

describe("perp-markets explorer worker job", () => {
  test("one index row and one detail per symbol on a fresh venue", async () => {
    const { index, details } = await fetchPerpMarketsExplorerFresh(NOW);

    const symbols = index.markets.map((m) => m.symbol);
    expect(symbols).toEqual(["AIGENSYN", "BTC", "ETH", "PEPE", "SHIB", "XTZ"]);
    expect(details.map((d) => d.summary)).toEqual(index.markets);
    const btc = index.markets[1];
    expect(btc.venues).toEqual(["binance", "bybit", "hyperliquid", "lighter"]);
    expect(btc.openInterest).toEqual({
      usd: Math.round(1661967993.03 + 1104787404.2565024 + 92889986.74536),
      venueCount: 3,
    });
    expect(btc.volume24h?.venueCount).toBe(4);
    expect(index.venues.filter((v) => !v.stale).map((v) => v.venue)).toEqual([
      "hyperliquid",
      "binance",
      "bybit",
      "lighter",
    ]);
  });
});

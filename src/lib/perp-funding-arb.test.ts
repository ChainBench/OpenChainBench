import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fetchPerpFundingArbFresh } from "@/lib/perp-funding-arb";
import { SnapshotSourceError } from "@/lib/perp-markets/snapshot-source";

const NOW = new Date("2026-12-08T11:06:00Z");
const golden = readFileSync(
  path.resolve(
    __dirname,
    "../../harnesses/perp-markets/testdata/snapshot.golden.json",
  ),
  "utf8",
);
const COST_SERIES = 'perp_fees_all_in_bps_tier{notional="10000"}';

const tiers = [
  { venue: "hyperliquid", chain: "BTC", value: "4" },
  { venue: "binance", chain: "BTC", value: "6" },
  { venue: "binance", chain: "PEPE", value: "9" },
];

let snapshotBody = golden;
let promDown = false;
let server: ReturnType<typeof Bun.serve>;
const previous = {
  prom: process.env.PROMETHEUS_URL,
  snapshot: process.env.PERP_MARKETS_SNAPSHOT_URL,
};

function promAnswer(query: string): Response {
  if (promDown) return new Response("unavailable", { status: 503 });
  const result = query.includes(COST_SERIES)
    ? tiers.map(({ venue, chain, value }) => ({
        metric: { venue, chain, notional: "10000" },
        value: [NOW.getTime() / 1000, value],
      }))
    : [];
  return Response.json({
    status: "success",
    data: { resultType: "vector", result },
  });
}

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/snapshot.json") {
        return new Response(snapshotBody, {
          headers: { "content-type": "application/json" },
        });
      }
      return promAnswer(url.searchParams.get("query") ?? "");
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  process.env.PROMETHEUS_URL = base;
  process.env.PERP_MARKETS_SNAPSHOT_URL = `${base}/snapshot.json`;
});

afterAll(() => {
  server.stop(true);
  process.env.PROMETHEUS_URL = previous.prom;
  process.env.PERP_MARKETS_SNAPSHOT_URL = previous.snapshot;
});

beforeEach(() => {
  snapshotBody = golden;
  promDown = false;
});

describe("perp-funding-arb worker job", () => {
  test("nets only the pairs whose two legs are measured", async () => {
    const screen = await fetchPerpFundingArbFresh(NOW);
    const row = (symbol: string) =>
      screen.rows.find((r) => r.symbol === symbol);

    const symbols = screen.rows.map((r) => r.symbol).sort();
    expect(symbols).toEqual(["BTC", "ETH", "PEPE"]);
    const btc = row("BTC");
    expect([btc?.long.venue, btc?.short.venue]).toEqual([
      "binance",
      "hyperliquid",
    ]);
    expect(btc?.roundTripBps).toBe(20);
    expect(btc?.netAprPct).toBeCloseTo(
      (btc?.grossAprPct ?? Number.NaN) - (0.2 * 365) / 7,
      10,
    );

    expect(row("ETH")?.netAprPct).toBeUndefined();
    const pepe = row("PEPE");
    expect([pepe?.long.venue, pepe?.short.venue]).toEqual([
      "hyperliquid",
      "bybit",
    ]);
    expect(pepe?.netAprPct).toBeUndefined();
    const binance = pepe?.quotes.find((q) => q.venue === "binance");
    expect(binance?.costBps).toBe(9);
  });

  test("cost tiers down: gross published, net absent", async () => {
    promDown = true;

    const screen = await fetchPerpFundingArbFresh(NOW);

    expect(screen.costTiers).toBe("unavailable");
    expect(screen.rows).toHaveLength(3);
    expect(screen.rows.every((r) => r.netAprPct === undefined)).toBe(true);
  });

  test("a snapshot off the contract fails with a decode error", async () => {
    snapshotBody = JSON.stringify({ version: 2 });

    const failure = await fetchPerpFundingArbFresh(NOW).catch(
      (e: unknown) => e,
    );

    expect(failure).toBeInstanceOf(SnapshotSourceError);
    expect(failure).toMatchObject({ code: "decode" });
  });
});

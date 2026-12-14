import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { writeCohortSnapshot } from "@/lib/cohort-snapshot";
import { perpMarketHref } from "@/lib/perp-screens/market-href";

mock.module("next/cache", () => ({
  unstable_cache: <T>(fn: T) => fn,
}));
const {
  fetchPerpMarketLookup,
  fetchPerpMarketsExplorerFresh,
  fetchPerpMarketsIndex,
  perpMarketKey,
  PERP_MARKETS_INDEX_KEY,
} = await import("@/lib/perp-markets-explorer");

const NOW = new Date("2026-12-08T11:06:00Z");
const MINUTE_MS = 60_000;
const golden = readFileSync(
  path.resolve(
    __dirname,
    "../../harnesses/perp-markets/testdata/snapshot.golden.json",
  ),
  "utf8",
);

const ENV = [
  "PERP_MARKETS_SNAPSHOT_URL",
  "COHORT_KV_REST_API_URL",
  "COHORT_KV_REST_API_TOKEN",
] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

let snapshotBody = golden;
let server: ReturnType<typeof Bun.serve>;
const store = new Map<string, string>();

async function redis(req: Request): Promise<Response> {
  const [cmd, key, value] = (await req.json()) as string[];
  if (cmd === "SET") store.set(key, value);
  return Response.json({
    result: cmd === "GET" ? (store.get(key) ?? null) : "OK",
  });
}

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (req.method === "POST") return redis(req);
      return new Response(snapshotBody, {
        headers: { "content-type": "application/json" },
      });
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  process.env.PERP_MARKETS_SNAPSHOT_URL = `${base}/snapshot.json`;
  process.env.COHORT_KV_REST_API_URL = base;
  process.env.COHORT_KV_REST_API_TOKEN = "worker";
});

afterAll(() => {
  server.stop(true);
  mock.restore();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

beforeEach(() => {
  snapshotBody = golden;
  store.clear();
});

async function publish({ index = true } = {}) {
  const explorer = await fetchPerpMarketsExplorerFresh(NOW);
  if (index) await writeCohortSnapshot(PERP_MARKETS_INDEX_KEY, explorer.index);
  for (const detail of explorer.details) {
    await writeCohortSnapshot(perpMarketKey(detail.summary.slug), detail);
  }
  return explorer;
}

function lastSegment(href: string): string {
  return href.slice(href.lastIndexOf("/") + 1);
}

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

describe("perp-markets symbol page read", () => {
  test("a non-ASCII symbol opens from its encoded link", async () => {
    snapshotBody = golden.replace('"XTZ"', '"哈基米"');
    await publish();

    const page = await fetchPerpMarketLookup(
      lastSegment(perpMarketHref("哈基米")),
      NOW,
    );

    expect(page.state).toBe("listed");
    if (page.state !== "listed") return;
    expect(page.summary.symbol).toBe("哈基米");
    expect(page.detail.state).toBe("live");
  });

  test("a venue's own name for the coin points to the symbol", async () => {
    await publish();

    const pages = await Promise.all(
      ["kPEPE", "1000pepeusdt", "BTC"].map((s) => fetchPerpMarketLookup(s, NOW)),
    );

    expect(pages.map((p) => (p.state === "alias" ? p.slug : p.state))).toEqual(
      ["pepe", "pepe", "listed"],
    );
  });

  test.each([
    ["no index, details present", { index: false }, "btc"],
    ["a symbol the index does not list", { index: true }, "free-money"],
    ["a malformed escape", { index: true }, "%E0%A4%A"],
  ])("%s is unlisted", async (_, published, segment) => {
    await publish(published);

    expect(await fetchPerpMarketLookup(segment, NOW)).toEqual({
      state: "unlisted",
    });
  });

  test("an index off the schema reads as an error, logged", async () => {
    await writeCohortSnapshot(PERP_MARKETS_INDEX_KEY, { markets: "none" });
    const logged = spyOn(console, "error").mockImplementation(() => {});

    const read = await fetchPerpMarketsIndex(NOW);
    const page = await fetchPerpMarketLookup("btc", NOW);

    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
    expect(read).toEqual({ state: "error" });
    expect(page).toEqual({ state: "unlisted" });
  });

  test("eleven minutes after the snapshot the index reads delayed", async () => {
    const { index } = await publish();
    const later = new Date(Date.parse(index.snapshotAt) + 11 * MINUTE_MS);

    const read = await fetchPerpMarketsIndex(later);

    expect(read.state).toBe("delayed");
    if (read.state !== "delayed") return;
    expect(read.screen.markets).toEqual(index.markets);
    expect(read.screen.venues.filter((v) => !v.stale)).toEqual([]);
  });
});

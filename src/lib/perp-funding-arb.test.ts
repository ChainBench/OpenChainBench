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
import { SnapshotSourceError } from "@/lib/perp-markets/snapshot-source";

mock.module("next/cache", () => ({
  unstable_cache: <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => {
    let last: { value: R } | undefined;
    return async (...args: A): Promise<R> => {
      try {
        last = { value: await fn(...args) };
        return last.value;
      } catch (err) {
        if (last) return last.value;
        throw err;
      }
    };
  },
}));
const { fetchPerpFundingArb, fetchPerpFundingArbFresh, PERP_FUNDING_ARB_KEY } =
  await import("@/lib/perp-funding-arb");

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

const MINUTE_MS = 60_000;
const ENV = [
  "PROMETHEUS_URL",
  "PERP_MARKETS_SNAPSHOT_URL",
  "COHORT_KV_REST_API_URL",
  "COHORT_KV_REST_API_TOKEN",
] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

let snapshotBody = golden;
let promDown = false;
let server: ReturnType<typeof Bun.serve>;
const store = new Map<string, string>();

async function redis(req: Request): Promise<Response> {
  const [cmd, key, value] = (await req.json()) as string[];
  if (cmd === "SET") store.set(key, value);
  return Response.json({
    result: cmd === "GET" ? (store.get(key) ?? null) : "OK",
  });
}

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
      if (req.method === "POST") return redis(req);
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
  promDown = false;
  store.clear();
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
      "lighter",
    ]);
    expect(pepe?.netAprPct).toBeUndefined();
    const binance = pepe?.quotes.find((q) => q.venue === "binance");
    expect(binance?.costBps).toBe(9);
  });

  test("cost tiers down: gross published, net absent, logged", async () => {
    promDown = true;
    const logged = spyOn(console, "error").mockImplementation(() => {});

    const screen = await fetchPerpFundingArbFresh(NOW);

    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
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

describe("perp-funding-arb page read", () => {
  const minutesAfter = (iso: string, minutes: number) =>
    new Date(Date.parse(iso) + minutes * MINUTE_MS);

  test("a blob the worker just wrote reads live", async () => {
    const screen = await fetchPerpFundingArbFresh(NOW);
    await writeCohortSnapshot(PERP_FUNDING_ARB_KEY, screen);

    const read = await fetchPerpFundingArb(minutesAfter(screen.snapshotAt, 9));

    expect(read).toEqual({ state: "live", screen });
  });

  test("past ten minutes the snapshot reads delayed", async () => {
    const screen = await fetchPerpFundingArbFresh(NOW);
    await writeCohortSnapshot(PERP_FUNDING_ARB_KEY, screen);

    const read = await fetchPerpFundingArb(
      minutesAfter(screen.snapshotAt, 11),
    );

    expect(read.state).toBe("delayed");
    if (read.state !== "delayed") return;
    expect(read.screen.rows).toEqual(screen.rows);
    expect(read.screen.venues.filter((v) => !v.stale)).toEqual([]);
  });

  test.each([
    ["no blob", null],
    ["a blob written eleven minutes ago", 11 * MINUTE_MS],
  ])("%s reads missing", async (_, ageMs) => {
    if (ageMs !== null) {
      const screen = await fetchPerpFundingArbFresh(NOW);
      const asOf = Date.now() - ageMs;
      const envelope = JSON.stringify({ data: screen, asOf });
      store.set(`ocb:cohort:${PERP_FUNDING_ARB_KEY}:v1`, envelope);
    }

    expect(await fetchPerpFundingArb(NOW)).toEqual({ state: "missing" });
  });

  async function loggedRead() {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    const read = await fetchPerpFundingArb(NOW);
    const calls = logged.mock.calls.length;
    logged.mockRestore();
    return { read, calls };
  }

  test("a blob off the schema reads as an error, logged", async () => {
    await writeCohortSnapshot(PERP_FUNDING_ARB_KEY, { rows: "none" });

    expect(await loggedRead()).toEqual({ read: { state: "error" }, calls: 1 });
  });

  test("a KV outage keeps serving the last screen read", async () => {
    const screen = await fetchPerpFundingArbFresh(NOW);
    await writeCohortSnapshot(PERP_FUNDING_ARB_KEY, screen);
    const later = minutesAfter(screen.snapshotAt, 9);
    await fetchPerpFundingArb(later);
    const kv = process.env.COHORT_KV_REST_API_URL;
    process.env.COHORT_KV_REST_API_URL = "http://127.0.0.1:1";

    const read = await fetchPerpFundingArb(later);

    process.env.COHORT_KV_REST_API_URL = kv;
    expect(read).toEqual({ state: "live", screen });
  });

  test("KV not configured reads as an error, logged", async () => {
    delete process.env.COHORT_KV_REST_API_TOKEN;

    const result = await loggedRead();

    process.env.COHORT_KV_REST_API_TOKEN = "worker";
    expect(result).toEqual({ read: { state: "error" }, calls: 1 });
  });
});

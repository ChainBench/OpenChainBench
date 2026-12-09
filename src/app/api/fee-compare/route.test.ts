import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { quietConsole } from "@/test/quiet-console";
import type { MarketRate } from "@/lib/fee-compare";
import { GET } from "./route";

const muted = quietConsole();
const realFetch = globalThis.fetch;
const HOUR_MS = 3_600_000;
const WALLET = "0x1111111111111111111111111111111111111111";

let clock = Date.parse("2026-12-09T12:00:00Z");
let ip = 0;
const NATIVE = "";
const NATIVE_BTC = [{ universe: [{ name: "BTC" }] }, [{ dayNtlVlm: "900" }]];
const GAINS_BTC_PAIR = { from: "BTC", to: "USD", feeIndex: "0" };
const GAINS_BTC_FEE = { totalPositionSizeFeeP: "350000000" };

let hlDexes: Record<string, unknown>;
let hlRequests: string[];
let paradexDown: boolean;
let paradexRequests: number;
let edgexContracts: unknown[];

function hip3Dex(dex: string, markets: ReadonlyArray<[string, number]>) {
  return [
    {
      universe: markets.map(([name]) => ({
        name: `${dex}:${name}`,
        deployerFeeScale: "1.0",
        growthMode: "enabled",
      })),
    },
    markets.map(([, volume]) => ({ dayNtlVlm: String(volume) })),
  ];
}

function hyperliquidInfo(body: { type: string; dex?: string }) {
  hlRequests.push(body.type);
  switch (body.type) {
    case "userFees":
      return Response.json({ userCrossRate: "0.00045", userAddRate: "0.00015" });
    case "metaAndAssetCtxs":
      return Response.json(hlDexes[body.dex ?? NATIVE] ?? null);
    case "perpDexs":
      return Response.json([
        null,
        ...Object.keys(hlDexes).filter((d) => d !== NATIVE).map((name) => ({ name })),
      ]);
    case "userFills":
    case "userFunding":
      return Response.json([]);
    default:
      return Response.json({});
  }
}

function fakeVenues() {
  hlRequests = [];
  hlDexes = { [NATIVE]: NATIVE_BTC };
  paradexDown = false;
  paradexRequests = 0;
  edgexContracts = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.hyperliquid.xyz/info") {
      return hyperliquidInfo(JSON.parse(String(init?.body)) as { type: string; dex?: string });
    }
    if (url.includes("gains.trade/trading-variables")) {
      return Response.json({ pairs: [GAINS_BTC_PAIR], fees: [GAINS_BTC_FEE], collaterals: [] });
    }
    if (url === "https://indexer.dydx.trade/v4/perpetualMarkets") {
      return Response.json({ markets: { "BTC-USD": { status: "ACTIVE" } } });
    }
    if (url.endsWith("/v1/markets?market=SOL-USD-PERP")) paradexRequests += 1;
    if (paradexDown && url.includes("paradex.trade")) return new Response("", { status: 500 });
    if (url.includes("edgex.exchange/api/v2/public/meta/getMetaData")) {
      return Response.json({ data: { contractList: edgexContracts } });
    }
    return Response.json({});
  }) as typeof fetch;
}

async function compare(params: Record<string, string>) {
  ip += 1;
  const res = await GET(new Request(`http://localhost/api/fee-compare?${new URLSearchParams(params)}`, {
    headers: { "x-vercel-forwarded-for": `198.51.100.${ip}` },
  }));
  expect(res.status).toBe(200);
  return (await res.json()) as {
    venueA: { wallet: unknown; market: MarketRate };
    venueB: { rateBps: number; rateIsLive: boolean; market: MarketRate };
    comparison: { aToBSim: unknown };
    simulated: { cheaperSlug: string | null } | null;
  };
}

beforeEach(() => {
  clock += 2 * HOUR_MS;
  setSystemTime(new Date(clock));
  fakeVenues();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

afterAll(() => {
  setSystemTime();
});

describe("fee compare with EntropyIO", () => {
  test("EntropyIO rate is the HL base times the dex multiplier", async () => {
    hlDexes.io = [{ universe: [{ deployerFeeScale: "1.0" }] }, [{ dayNtlVlm: "100" }]];
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy" });
    expect(body.venueB.rateBps).toBeCloseTo(9);
    expect(body.venueB.rateIsLive).toBe(true);
  });

  test("unreadable dex falls back to a rate not marked live", async () => {
    hlDexes.io = { error: "unknown dex" };
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy" });
    expect(body.venueB.rateBps).toBeCloseTo(0.9);
    expect(body.venueB.rateIsLive).toBe(false);
    expect(muted.errors()).toHaveBeenCalledWith("[fee-compare] entropy rate", expect.any(Error));
  });

  test("no wallet analysis against EntropyIO", async () => {
    hlDexes.io = [{ universe: [{ deployerFeeScale: "1.0" }] }, [{ dayNtlVlm: "100" }]];
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", wallet: WALLET });
    expect(hlRequests).not.toContain("userFills");
    expect(body.venueA.wallet).toBeNull();
    expect(body.comparison.aToBSim).toBeNull();
  });

  test("still reads the wallet against Paradex", async () => {
    await compare({ venueA: "hyperliquid", venueB: "paradex", wallet: WALLET });
    expect(hlRequests).toContain("userFills");
  });
});

describe("fee compare on one market", () => {
  test("BTC: Gains at 3.5 bps is cheaper than Hyperliquid at 4.5", async () => {
    const body = await compare({ venueA: "hyperliquid", venueB: "gains", market: "BTC", notional: "10000" });
    expect(body.venueA.market).toMatchObject({ status: "listed", symbol: "BTC" });
    expect(body.venueA.market.status === "listed" && body.venueA.market.takerBps).toBeCloseTo(4.5);
    expect(body.venueB.market.status === "listed" && body.venueB.market.takerBps).toBeCloseTo(3.5);
    expect(body.simulated?.cheaperSlug).toBe("gains");
  });

  test("NVDA: busiest HIP-3 market on Hyperliquid, unlisted on dYdX", async () => {
    hlDexes.xyz = hip3Dex("xyz", [["NVDA", 5_000]]);
    hlDexes.io = hip3Dex("io", [["NVDA", 300]]);
    const body = await compare({ venueA: "hyperliquid", venueB: "dydx", market: "NVDA", notional: "10000" });
    expect(body.venueA.market).toMatchObject({ status: "listed", symbol: "xyz:NVDA" });
    expect(body.venueA.market.status === "listed" && body.venueA.market.takerBps).toBeCloseTo(0.9);
    expect(body.venueB.market).toEqual({ status: "unlisted" });
    expect(body.simulated).toBeNull();
  });

  test("a venue that does not answer shows no rate", async () => {
    paradexDown = true;
    const body = await compare({ venueA: "hyperliquid", venueB: "paradex", market: "ETH", notional: "10000" });
    expect(body.venueB.market).toEqual({ status: "unavailable", reason: "venue_unreachable" });
    expect(body.simulated).toBeNull();
  });

  test("rejects a market outside the list", async () => {
    ip += 1;
    const res = await GET(new Request("http://localhost/api/fee-compare?market=DOGE", {
      headers: { "x-vercel-forwarded-for": `198.51.100.${ip}` },
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_market" });
  });

  test("Hyperliquid's markets are read once for every market", async () => {
    hlDexes.xyz = hip3Dex("xyz", [["NVDA", 5_000]]);
    await compare({ venueA: "hyperliquid", venueB: "gains", market: "BTC" });
    await compare({ venueA: "hyperliquid", venueB: "gains", market: "NVDA" });
    expect(hlRequests.filter((t) => t === "metaAndAssetCtxs")).toHaveLength(2);
  });

  test("an unreadable dex leaves the native market priced", async () => {
    hlDexes.km = { error: "unknown dex" };
    const body = await compare({ venueA: "hyperliquid", venueB: "gains", market: "BTC" });
    expect(body.venueA.market).toMatchObject({ status: "listed", symbol: "BTC" });
  });

  test("an unreadable dex leaves a HIP-3 market unpriced", async () => {
    hlDexes.xyz = hip3Dex("xyz", [["NVDA", 5_000]]);
    hlDexes.km = { error: "unknown dex" };
    const body = await compare({ venueA: "hyperliquid", venueB: "gains", market: "NVDA" });
    expect(body.venueA.market).toEqual({ status: "unavailable", reason: "venue_unreachable" });
  });

  test("a failed venue is asked again after a minute, not on every request", async () => {
    paradexDown = true;
    await compare({ venueA: "hyperliquid", venueB: "paradex", market: "SOL" });
    await compare({ venueA: "hyperliquid", venueB: "paradex", market: "SOL" });
    expect(paradexRequests).toBe(1);
    clock += 61_000;
    setSystemTime(new Date(clock));
    await compare({ venueA: "hyperliquid", venueB: "paradex", market: "SOL" });
    expect(paradexRequests).toBe(2);
  });

  test("a missing fee is no rate, not a zero rate", async () => {
    edgexContracts = [
      { contractName: "BTCUSDC", defaultTakerFeeRate: null, defaultMakerFeeRate: "0.0002", enableTrade: true },
    ];
    const body = await compare({ venueA: "hyperliquid", venueB: "edgex", market: "BTC" });
    expect(body.venueB.market).toEqual({ status: "unavailable", reason: "venue_unreachable" });
  });
});

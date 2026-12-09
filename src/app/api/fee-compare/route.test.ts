import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { quietConsole } from "@/test/quiet-console";
import { GET } from "./route";

const muted = quietConsole();
const realFetch = globalThis.fetch;
const HOUR_MS = 3_600_000;
const WALLET = "0x1111111111111111111111111111111111111111";

let clock = Date.parse("2026-12-09T12:00:00Z");
let ip = 0;
let entropyDex: unknown;
let hlRequests: string[];

function fakeVenues() {
  hlRequests = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.hyperliquid.xyz/info") {
      const { type } = JSON.parse(String(init?.body)) as { type: string };
      hlRequests.push(type);
      if (type === "userFees") return Response.json({ userCrossRate: "0.00045", userAddRate: "0.00015" });
      if (type === "metaAndAssetCtxs") return Response.json(entropyDex);
      if (type === "userFills" || type === "userFunding") return Response.json([]);
    }
    if (url.includes("gains.trade/trading-variables")) return Response.json({ pairs: [], fees: [], collaterals: [] });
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
    venueA: { wallet: unknown };
    venueB: { rateBps: number; rateIsLive: boolean };
    comparison: { aToBSim: unknown };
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
    entropyDex = [{ universe: [{ deployerFeeScale: "1.0" }] }, [{ dayNtlVlm: "100" }]];
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy" });
    expect(body.venueB.rateBps).toBeCloseTo(9);
    expect(body.venueB.rateIsLive).toBe(true);
  });

  test("unreadable dex falls back to a rate not marked live", async () => {
    entropyDex = { error: "unknown dex" };
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy" });
    expect(body.venueB.rateBps).toBeCloseTo(0.9);
    expect(body.venueB.rateIsLive).toBe(false);
    expect(muted.errors()).toHaveBeenCalledWith("[fee-compare] entropy rate", expect.any(Error));
  });

  test("no wallet analysis against EntropyIO", async () => {
    entropyDex = [{ universe: [{ deployerFeeScale: "1.0" }] }, [{ dayNtlVlm: "100" }]];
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

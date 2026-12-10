import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { isolateEnv } from "@/test/env";
import { quietConsole } from "@/test/quiet-console";
import type { Execution, MarketRate } from "@/lib/fee-compare";
import gainsSnapshot from "./fixtures/gains-snapshot.json";
import gmxEth from "./fixtures/gmx-eth-snapshot.json";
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
const GAINS_XAU_PAIR = { from: "XAU", to: "USD", feeIndex: "0" };
const GAINS_PRICES_URL = "https://backend-pricing.eu.gains.trade/charts";
const GAINS_SNAPSHOT_WINDOW = 1027310;
const GMX_API = "https://arbitrum-api.gmxinfra.io";
const ARBITRUM_RPC = "https://arb1.arbitrum.io/rpc";
const GMX_SUBSQUID =
  "https://gmx.squids.live/gmx-synthetics-arbitrum:prod/api/graphql";
const GMX_ETH_MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const ARBITRUM_WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const ARBITRUM_USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const GMX_ETH_LISTING = {
  marketToken: GMX_ETH_MARKET,
  indexToken: ARBITRUM_WETH,
  longToken: ARBITRUM_WETH,
  shortToken: ARBITRUM_USDC,
};
const GMX_FIVE_BPS_TRADE = {
  sizeDeltaUsd: `10000${"0".repeat(30)}`,
  positionFeeAmount: "5000000",
};
const ETH_AND_BTC = [
  { universe: [{ name: "BTC" }, { name: "ETH" }] },
  [{ dayNtlVlm: "900" }, { dayNtlVlm: "900" }],
];
const SOL_AND_BTC = [
  { universe: [{ name: "BTC" }, { name: "SOL" }] },
  [{ dayNtlVlm: "900" }, { dayNtlVlm: "900" }],
];

function gainsSnapshotNow() {
  const { variables } = gainsSnapshot;
  const { startTs, windowsDuration } = variables.oiWindowsSettings;
  const nowWindow = Math.floor((Date.now() / 1000 - startTs) / windowsDuration);
  const shift = nowWindow - GAINS_SNAPSHOT_WINDOW;
  const oiWindows = variables.oiWindows.map((windows) =>
    Object.fromEntries(
      Object.entries(windows).map(([id, w]) => [String(Number(id) + shift), w]),
    ),
  );
  return { ...variables, oiWindows };
}
const PARADEX_XAU = {
  symbol: "XAU-USD-PERP",
  fee_config: {
    interactive_fee: { taker_fee: { fee: "0" }, maker_fee: { fee: "0" } },
    api_fee: { taker_fee: { fee: "0.0002" }, maker_fee: { fee: "0.00005" } },
  },
};

let hlDexes: Record<string, unknown>;
let hlRequests: string[];
let paradexDown: boolean;
let paradexRequests: number;
let edgexContracts: unknown[];
let entropyBuilderBps: string | null;
let gainsVariables: unknown;
let gainsPricesDown: boolean;
let arbitrumDown: boolean;
let dataStoreHasCode: boolean;
let gmxEthPrice: unknown;
let oracleStateReads: number;
let hlBook: unknown;
let hlBookFailures: number;
let hlBookBySigFigs: Record<number, unknown>;
let dydxBook: unknown;
let paradexBook: unknown;
let edgexBook: unknown;

const level = (px: string, sz: string) => ({ px, sz });
const dydxLevel = (price: string, size: string) => ({ price, size });

const PARADEX_BTC = {
  symbol: "BTC-USD-PERP",
  fee_config: {
    interactive_fee: { taker_fee: { fee: "0" }, maker_fee: { fee: "0" } },
    api_fee: { taker_fee: { fee: "0.0002" }, maker_fee: { fee: "0" } },
  },
};
const EDGEX_BTC = {
  contractId: "10000001",
  contractName: "BTCUSDC",
  defaultTakerFeeRate: "0.00038",
  defaultMakerFeeRate: "0.00015",
  enableTrade: true,
};
const PARADEX_BOOK_URL =
  "https://api.prod.paradex.trade/v1/orderbook/BTC-USD-PERP/interactive?depth=100";
const EDGEX_DEPTH_URL =
  "https://edgex-prod-v2.edgex.exchange/api/v2/public/quote/getDepth" +
  "?contractId=10000001&level=200";

const PROMETHEUS = "http://localhost:9090";
const ENTROPY_BUILDER_FEE = 'hl_frontend_effective_fee_bps_v2{builder="entropy"}';
isolateEnv(["PROMETHEUS_URL"]);

function prometheusVector(value: string | null) {
  const result = value === null ? [] : [{ metric: {}, value: [0, value] }];
  return Response.json({ status: "success", data: { resultType: "vector", result } });
}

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

function l2Book(nSigFigs: number | undefined) {
  if (hlBookFailures > 0) {
    hlBookFailures -= 1;
    return new Response(null, { status: 502 });
  }
  if (nSigFigs === undefined) return Response.json(hlBook);
  const aggregated = hlBookBySigFigs[nSigFigs];
  return aggregated === undefined
    ? new Response(null, { status: 500 })
    : Response.json(aggregated);
}

function hyperliquidInfo(body: { type: string; dex?: string; nSigFigs?: number }) {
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
    case "l2Book":
      return l2Book(body.nSigFigs);
    case "userFills":
    case "userFunding":
      return Response.json([]);
    default:
      return Response.json({});
  }
}

type RpcCall = { id: number; params: [{ data: string }] };

function dataStoreAnswers(calls: RpcCall[]) {
  const values: Record<string, string> = gmxEth.dataStore;
  return Response.json(
    calls.flatMap(({ id, params: [{ data }] }) => {
      const value = dataStoreHasCode ? values[`0x${data.slice(10)}`] : "0x";
      return value === undefined ? [] : [{ jsonrpc: "2.0", id, result: value }];
    }),
  );
}

function gmxFake(url: string, init?: RequestInit): Response | null {
  if (url === `${GMX_API}/markets`) {
    return Response.json({ markets: [GMX_ETH_LISTING] });
  }
  if (url === `${GMX_API}/tokens`) {
    return Response.json({ tokens: [{ address: ARBITRUM_WETH, decimals: 18 }] });
  }
  if (url === `${GMX_API}/prices/tickers`) {
    oracleStateReads += 1;
    const price = gmxEthPrice as object;
    return Response.json([{ tokenAddress: ARBITRUM_WETH, ...price }]);
  }
  if (url === GMX_SUBSQUID) {
    return Response.json({ data: { tradeActions: [GMX_FIVE_BPS_TRADE] } });
  }
  if (url === ARBITRUM_RPC && Array.isArray(JSON.parse(String(init?.body)))) {
    if (arbitrumDown) return new Response("", { status: 503 });
    return dataStoreAnswers(JSON.parse(String(init?.body)) as RpcCall[]);
  }
  return null;
}

function fakeVenues() {
  hlRequests = [];
  hlDexes = { [NATIVE]: NATIVE_BTC };
  paradexDown = false;
  entropyBuilderBps = "1.5";
  paradexRequests = 0;
  edgexContracts = [];
  gainsVariables = {
    pairs: [GAINS_BTC_PAIR, GAINS_XAU_PAIR],
    fees: [GAINS_BTC_FEE],
    collaterals: [],
  };
  gainsPricesDown = false;
  arbitrumDown = false;
  dataStoreHasCode = true;
  gmxEthPrice = gmxEth.ethPrice;
  oracleStateReads = 0;
  hlBook = { levels: [[level("99.9", "1000")], [level("100.1", "1000")]] };
  hlBookFailures = 0;
  hlBookBySigFigs = {};
  dydxBook = {
    bids: [dydxLevel("99.99", "1000")],
    asks: [dydxLevel("100.01", "1000")],
  };
  paradexBook = { bids: [["99.99", "1000"]], asks: [["100.01", "1000"]] };
  edgexBook = {
    data: [{ bids: [dydxLevel("99.8", "1000")], asks: [dydxLevel("100.2", "1000")] }],
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://api.hyperliquid.xyz/info") {
      return hyperliquidInfo(
        JSON.parse(String(init?.body)) as { type: string; dex?: string; nSigFigs?: number },
      );
    }
    const gmx = gmxFake(url, init);
    if (gmx) return gmx;
    if (url.includes("gains.trade/trading-variables")) {
      return Response.json(gainsVariables);
    }
    if (url === GAINS_PRICES_URL) {
      oracleStateReads += 1;
      return gainsPricesDown
        ? new Response("", { status: 502 })
        : Response.json(gainsSnapshot.prices);
    }
    if (url === "https://indexer.dydx.trade/v4/orderbooks/perpetualMarket/BTC-USD") {
      return Response.json(dydxBook);
    }
    if (url === "https://indexer.dydx.trade/v4/perpetualMarkets") {
      return Response.json({ markets: { "BTC-USD": { status: "ACTIVE" } } });
    }
    if (url.endsWith("/v1/markets?market=XAU-USD-PERP")) return Response.json({ results: [PARADEX_XAU] });
    if (url.endsWith("/v1/markets?market=SOL-USD-PERP")) paradexRequests += 1;
    if (paradexDown && url.includes("paradex.trade")) return new Response("", { status: 500 });
    if (url.endsWith("/v1/markets?market=BTC-USD-PERP")) {
      return Response.json({ results: [PARADEX_BTC] });
    }
    if (url === PARADEX_BOOK_URL) return Response.json(paradexBook);
    if (url === EDGEX_DEPTH_URL) return Response.json(edgexBook);
    if (url.startsWith(`${PROMETHEUS}/api/v1/query`)) {
      const query = new URL(url).searchParams.get("query");
      return prometheusVector(query === ENTROPY_BUILDER_FEE ? entropyBuilderBps : null);
    }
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
    simulated: {
      cheaperSlug: string | null;
      saved: number;
      includesSlippage: boolean;
      aExecution: Execution;
      bExecution: Execution;
    } | null;
  };
}

beforeEach(() => {
  process.env.PROMETHEUS_URL = PROMETHEUS;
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
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", wallet: WALLET });
    expect(body.venueB.rateBps).toBeCloseTo(9);
    expect(body.venueB.rateIsLive).toBe(true);
  });

  test("a comparison without a wallet carries no wallet rate", async () => {
    hlDexes.io = [{ universe: [{ deployerFeeScale: "1.0" }] }, [{ dayNtlVlm: "100" }]];
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy" });
    expect(Object.keys(body.venueB).sort()).toEqual(["market", "name", "slug", "wallet"]);
  });

  test("unreadable dex falls back to a rate not marked live", async () => {
    hlDexes.io = { error: "unknown dex" };
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", wallet: WALLET });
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
    gainsVariables = gainsSnapshotNow();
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

  test("GOLD: Gains quotes it as XAU/USD", async () => {
    hlDexes.xyz = hip3Dex("xyz", [["GOLD", 900]]);
    const body = await compare({ venueA: "hyperliquid", venueB: "gains", market: "GOLD" });
    expect(body.venueA.market).toMatchObject({ status: "listed", symbol: "xyz:GOLD" });
    expect(body.venueB.market).toMatchObject({ status: "listed", symbol: "XAU/USD", takerBps: 3.5 });
  });

  test("GOLD: EdgeX quotes it as XAUUSDC", async () => {
    edgexContracts = [
      { ...EDGEX_BTC, contractName: "XAUUSDC", defaultTakerFeeRate: "0.00045" },
    ];
    const body = await compare({ venueA: "hyperliquid", venueB: "edgex", market: "GOLD" });
    expect(body.venueB.market).toMatchObject({ status: "listed", symbol: "XAUUSDC" });
  });

  test("GOLD: Paradex quotes it as XAU-USD-PERP", async () => {
    const body = await compare({ venueA: "hyperliquid", venueB: "paradex", market: "GOLD" });
    expect(body.venueB.market).toMatchObject({ status: "listed", symbol: "XAU-USD-PERP", takerBps: 0 });
  });

  test("a venue that does not answer shows no rate", async () => {
    paradexDown = true;
    const body = await compare({ venueA: "hyperliquid", venueB: "paradex", market: "ETH", notional: "10000" });
    expect(body.venueB.market).toEqual({ status: "unavailable", reason: "venue_unreachable" });
    expect(body.simulated).toBeNull();
  });

  test("a Gains outage leaves a pair without Gains answered", async () => {
    const venues = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
      String(input).includes("gains.trade")
        ? Promise.resolve(new Response("", { status: 502 }))
        : venues(input, init)) as typeof fetch;
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.cheaperSlug).toBe("dydx");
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
      { ...EDGEX_BTC, defaultTakerFeeRate: null },
    ];
    const body = await compare({ venueA: "hyperliquid", venueB: "edgex", market: "BTC" });
    expect(body.venueB.market).toEqual({ status: "unavailable", reason: "venue_unreachable" });
  });
});

describe("EntropyIO on one market", () => {
  test("BTC is Hyperliquid's 4.5 bps plus a 1.5 bps builder fee", async () => {
    hlDexes.io = hip3Dex("io", [["NVDA", 300]]);
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", market: "BTC" });
    expect(body.venueA.market.status === "listed" && body.venueA.market.takerBps).toBeCloseTo(4.5);
    expect(body.venueB.market).toMatchObject({ status: "listed", symbol: "BTC" });
    expect(body.venueB.market.status === "listed" && body.venueB.market.takerBps).toBeCloseTo(6);
  });

  test("without the builder fee gauge EntropyIO shows no rate", async () => {
    hlDexes.io = hip3Dex("io", [["NVDA", 300]]);
    entropyBuilderBps = null;
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", market: "BTC" });
    expect(body.venueB.market).toEqual({ status: "unavailable", reason: "builder_fee_unavailable" });
  });

  test("a builder fee of zero is no measurement", async () => {
    entropyBuilderBps = "0";
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", market: "BTC" });
    expect(body.venueB.market).toEqual({ status: "unavailable", reason: "builder_fee_unavailable" });
  });

  test("EntropyIO trades its own io listing before the native one", async () => {
    hlDexes.io = hip3Dex("io", [["BTC", 10]]);
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", market: "BTC" });
    expect(body.venueA.market).toMatchObject({ status: "listed", symbol: "BTC" });
    expect(body.venueB.market).toMatchObject({ status: "listed", symbol: "io:BTC", live: false });
    expect(body.venueB.market.status === "listed" && body.venueB.market.takerBps).toBeCloseTo(2.4);
  });

  test("EntropyIO trades io:NVDA even when xyz:NVDA is busier", async () => {
    hlDexes.xyz = hip3Dex("xyz", [["NVDA", 5_000]]);
    hlDexes.io = hip3Dex("io", [["NVDA", 300]]);
    const body = await compare({ venueA: "hyperliquid", venueB: "entropy", market: "NVDA" });
    expect(body.venueA.market).toMatchObject({ symbol: "xyz:NVDA" });
    expect(body.venueB.market).toMatchObject({ status: "listed", symbol: "io:NVDA" });
  });
});

describe("slippage on a trade of the chosen size", () => {
  test("BTC buy: dYdX's tighter book beats Hyperliquid's lower fee", async () => {
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.includesSlippage).toBe(true);
    expect(body.simulated?.aExecution).toMatchObject({ status: "filled" });
    expect(body.simulated?.cheaperSlug).toBe("dydx");
  });

  test("a sell walks the bids", async () => {
    hlBook = {
      levels: [
        [level("99.9", "1000")],
        [level("100.1", "1"), level("101", "1000")],
      ],
    };
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
      side: "sell",
    });
    const execution = body.simulated?.aExecution;
    expect(execution?.status).toBe("filled");
    if (execution?.status === "filled") {
      expect(execution.slippageBps).toBeCloseTo(10, 6);
    }
  });

  test("a thin book is not priced and names no winner", async () => {
    hlBook = { levels: [[level("99.9", "10")], [level("100.1", "10")]] };
    hlBookBySigFigs = {
      4: { levels: [[level("99.9", "10")], [level("100.1", "40")]] },
    };
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.aExecution).toEqual({
      status: "too_thin",
      fillableUsd: 4004,
    });
    expect(body.simulated?.bExecution.status).toBe("filled");
    expect(body.simulated?.cheaperSlug).toBeNull();
    expect(body.simulated?.saved).toBe(0);
  });

  test("a deeper book that fails keeps the visible fillable size", async () => {
    hlBook = { levels: [[level("99.9", "10")], [level("100.1", "10")]] };
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.aExecution).toMatchObject({
      status: "too_thin",
      fillableUsd: 1001,
    });
  });

  test.each(["hyperliquid", "entropy"])(
    "%s past 20 levels walks the 4-digit book from the full-book mid",
    async (venue) => {
      hlBook = { levels: [[level("99.9", "10")], [level("100.1", "10")]] };
      hlBookBySigFigs = {
        4: { levels: [[level("99", "1000")], [level("100.2", "1000")]] },
      };
      const body = await compare({
        venueA: venue,
        venueB: "dydx",
        market: "BTC",
        notional: "10000",
      });
      const execution = body.simulated?.aExecution;
      expect(execution?.status).toBe("filled");
      if (execution?.status === "filled") {
        expect(execution.slippageBps).toBeCloseTo(20, 6);
      }
      expect(body.simulated?.includesSlippage).toBe(true);
    },
  );

  test("against Gains the verdict counts both venues' slippage", async () => {
    gainsVariables = gainsSnapshotNow();
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "gains",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.includesSlippage).toBe(true);
    expect(body.simulated?.cheaperSlug).toBe("gains");
    const hyperliquidCents = Math.round(
      (4.5 + (10_000 - (10_000 / 100.1) * 100)) * 100,
    );
    const gainsCents = Math.round((3.5 + 0.485728) * 100);
    expect(body.simulated?.saved).toBeCloseTo(
      (hyperliquidCents - gainsCents) / 100,
      9,
    );
  });

  test.each([
    ["BTC", "buy", "10000", 0.485728],
    ["BTC", "sell", "10000", 0.539166],
    ["SOL", "buy", "1000000", 15.946895],
    ["NVDA", "sell", "1000000", 8.082401],
  ] as const)(
    "Gains %s %s of $%s pays its contract's opening impact",
    async (market, side, notional, bps) => {
      gainsVariables = gainsSnapshotNow();
      hlDexes[NATIVE] = SOL_AND_BTC;
      hlDexes.xyz = hip3Dex("xyz", [["NVDA", 5_000]]);
      const body = await compare({
        venueA: "hyperliquid",
        venueB: "gains",
        market,
        side,
        notional,
      });
      const execution = body.simulated?.bExecution;
      expect(execution?.status).toBe("filled");
      if (execution?.status === "filled") {
        expect(execution.slippageBps).toBeCloseTo(bps, 4);
        expect(execution.slippageUsd).toBeCloseTo(
          (Number(notional) * bps) / 10_000,
          4,
        );
      }
    },
  );

  test.each([
    ["buy", "10000", 2.986808],
    ["sell", "1000000", 2.326992],
  ] as const)(
    "GMX ETH %s of $%s pays its price impact and oracle spread",
    async (side, notional, bps) => {
      hlDexes[NATIVE] = ETH_AND_BTC;
      const body = await compare({
        venueA: "hyperliquid",
        venueB: "gmx-v2",
        market: "ETH",
        side,
        notional,
      });
      const execution = body.simulated?.bExecution;
      expect(execution?.status).toBe("filled");
      if (execution?.status === "filled") {
        expect(execution.slippageBps).toBeCloseTo(bps, 4);
      }
    },
  );

  test("GMX state that does not load is not a zero slippage", async () => {
    hlDexes[NATIVE] = ETH_AND_BTC;
    arbitrumDown = true;
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "gmx-v2",
      market: "ETH",
      notional: "10000",
    });
    expect(body.simulated?.bExecution).toEqual({
      status: "unavailable",
      reason: "impact_unreachable",
    });
  });

  test("a Gains price feed that fails is not a zero slippage", async () => {
    gainsVariables = gainsSnapshotNow();
    gainsPricesDown = true;
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "gains",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.bExecution).toEqual({
      status: "unavailable",
      reason: "impact_unreachable",
    });
    expect(body.simulated?.includesSlippage).toBe(false);
  });

  test.each([
    ["GMX without DataStore code", "gmx-v2", "ETH", () => {
      dataStoreHasCode = false;
    }],
    ["GMX at a zero price", "gmx-v2", "ETH", () => {
      gmxEthPrice = { minPrice: "0", maxPrice: "0" };
    }],
    ["Gains without USDC skew", "gains", "BTC", () => {
      const vars = gainsSnapshotNow();
      gainsVariables = { ...vars, collaterals: [] };
    }],
    ["Gains with empty OI windows", "gains", "BTC", () => {
      const vars = gainsSnapshotNow();
      gainsVariables = {
        ...vars,
        oiWindowsSettings: { ...vars.oiWindowsSettings, windowsDuration: 0 },
      };
    }],
  ] as const)(
    "%s is no slippage figure",
    async (_, venue, market, corrupt) => {
      hlDexes[NATIVE] = ETH_AND_BTC;
      corrupt();
      const body = await compare({
        venueA: "hyperliquid",
        venueB: venue,
        market,
        notional: "10000",
      });
      expect(body.simulated?.bExecution).toEqual({
        status: "unavailable",
        reason: "impact_unreachable",
      });
    },
  );

  test("oracle state is read once for repeated comparisons", async () => {
    hlDexes[NATIVE] = ETH_AND_BTC;
    gainsVariables = gainsSnapshotNow();
    const ask = (venueB: string, market: string) =>
      compare({ venueA: "hyperliquid", venueB, market, notional: "10000" });
    await ask("gmx-v2", "ETH");
    await ask("gains", "BTC");
    const reads = oracleStateReads;
    await ask("gmx-v2", "ETH");
    await ask("gains", "BTC");
    expect(reads).toBe(2);
    expect(oracleStateReads).toBe(reads);
  });

  test("an order book that fails twice names no winner", async () => {
    dydxBook = { error: "down" };
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.bExecution).toEqual({
      status: "unavailable",
      reason: "venue_unreachable",
    });
    expect(body.simulated?.cheaperSlug).toBeNull();
  });

  test("an order book that fails once is read again", async () => {
    hlBookFailures = 1;
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.aExecution.status).toBe("filled");
    expect(body.simulated?.includesSlippage).toBe(true);
  });

  test("a crossed order book is not a negative slippage", async () => {
    dydxBook = {
      bids: [dydxLevel("100.05", "1000")],
      asks: [dydxLevel("100.01", "1000")],
    };
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "dydx",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.bExecution).toEqual({
      status: "unavailable",
      reason: "crossed_book",
    });
    expect(body.simulated?.includesSlippage).toBe(false);
  });

  test("costs a cent apart once rounded name the cheaper venue", async () => {
    paradexBook = {
      bids: [["99.94002", "1000"]],
      asks: [["100.05998", "1000"]],
    };
    const body = await compare({
      venueA: "dydx",
      venueB: "paradex",
      market: "BTC",
      notional: "10000",
    });
    expect(body.simulated?.cheaperSlug).toBe("paradex");
    expect(body.simulated?.saved).toBeCloseTo(0.01, 9);
  });

  test("Paradex web app: no taker fee, interactive book", async () => {
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "paradex",
      market: "BTC",
      notional: "10000",
    });
    expect(body.venueB.market).toMatchObject({ status: "listed", takerBps: 0 });
    const execution = body.simulated?.bExecution;
    expect(execution?.status).toBe("filled");
    if (execution?.status === "filled") {
      expect(execution.slippageBps).toBeCloseTo(1, 6);
    }
    expect(body.simulated?.cheaperSlug).toBe("paradex");
    expect(body.simulated?.saved).toBeCloseTo(13.49, 9);
  });

  test("EdgeX walks the depth of the contract it lists", async () => {
    edgexContracts = [EDGEX_BTC];
    const body = await compare({
      venueA: "hyperliquid",
      venueB: "edgex",
      market: "BTC",
      notional: "10000",
      side: "sell",
    });
    const execution = body.simulated?.bExecution;
    expect(execution?.status).toBe("filled");
    if (execution?.status === "filled") {
      expect(execution.slippageBps).toBeCloseTo(20, 6);
    }
    expect(body.simulated?.cheaperSlug).toBe("hyperliquid");
  });

  test("rejects a side other than buy or sell", async () => {
    ip += 1;
    const res = await GET(new Request("http://localhost/api/fee-compare?side=long", {
      headers: { "x-vercel-forwarded-for": `198.51.100.${ip}` },
    }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_side" });
  });
});

describe("requests per minute", () => {
  async function statuses(params: Record<string, string>, ipAddr: string) {
    const query = new URLSearchParams(params);
    const codes: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = await GET(new Request(`http://localhost/api/fee-compare?${query}`, {
        headers: { "x-vercel-forwarded-for": ipAddr },
      }));
      codes.push(res.status);
    }
    return codes;
  }

  test("six size comparisons in a minute are all answered", async () => {
    const codes = await statuses(
      { venueA: "hyperliquid", venueB: "gains", market: "BTC", notional: "10000" },
      "203.0.113.1",
    );
    expect(codes).toEqual([200, 200, 200, 200, 200, 200]);
  });

  test("a wallet analysis stays at five a minute", async () => {
    const codes = await statuses(
      { venueA: "hyperliquid", venueB: "gains", wallet: WALLET },
      "203.0.113.2",
    );
    expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
  });
});

import { z } from "zod";
import { cachedFor, decimal, getJson } from "./http";
import { marketAddress } from "./gmx";
import {
  type DataStoreRead,
  dataStoreKey,
  readDataStore,
} from "./gmx-datastore";
import { BPS, type Market } from "./markets";
import type { Execution, TradeSide } from "./orderbook";

const GMX_API = "https://arbitrum-api.gmxinfra.io";
const USD_DECIMALS = 30;
const FACTOR_PRECISION = 1e30;
const TOKEN_BALANCE_FLAG = "USE_OPEN_INTEREST_IN_TOKENS_FOR_BALANCE";
const ZERO = BigInt(0);
const STATE_TTL_MS = 30_000;
const price = decimal.pipe(z.number().positive());

const gmxMarkets = z.object({
  markets: z.array(
    z.object({
      marketToken: z.string(),
      indexToken: z.string(),
      longToken: z.string(),
      shortToken: z.string(),
    }),
  ),
});
const gmxTokens = z.object({
  tokens: z.array(z.object({ address: z.string(), decimals: z.number() })),
});
const gmxTickers = z.array(
  z.object({ tokenAddress: z.string(), minPrice: price, maxPrice: price }),
);

type Impact = { factor: number; exponent: number };

export type GmxMarketState = {
  minPrice: number;
  maxPrice: number;
  longOiUsd: number;
  shortOiUsd: number;
  virtualInventoryUsd: number | null;
  balanceInTokens: boolean;
  positive: Impact;
  negative: Impact;
  maxPositiveFactor: number;
  maxNegativeFactor: number;
};

type Interest = { long: number; short: number };

function impactUsd(diffUsd: number, { factor, exponent }: Impact): number {
  return diffUsd < 1 ? 0 : diffUsd ** exponent * factor;
}

function balanceImpactUsd(
  state: GmxMarketState,
  current: Interest,
  next: Interest,
): number {
  const currentDiff = Math.abs(current.long - current.short);
  const nextDiff = Math.abs(next.long - next.short);
  const sameSide =
    (current.long <= current.short) === (next.long <= next.short);
  if (!sameSide) {
    const gain = impactUsd(currentDiff, state.positive);
    const loss = impactUsd(nextDiff, state.negative);
    return gain - loss;
  }
  const improves = nextDiff < currentDiff;
  const impact = improves ? state.positive : state.negative;
  const delta = Math.abs(
    impactUsd(currentDiff, impact) - impactUsd(nextDiff, impact),
  );
  return improves ? delta : -delta;
}

function afterTrade(current: Interest, long: boolean, usd: number): Interest {
  return long
    ? { long: current.long + usd, short: current.short }
    : { long: current.long, short: current.short + usd };
}

function virtualInterest(inventoryUsd: number): Interest {
  return inventoryUsd > 0
    ? { long: 0, short: inventoryUsd }
    : { long: -inventoryUsd, short: 0 };
}

function cappedImpactUsd(
  state: GmxMarketState,
  impact: number,
  sizeUsd: number,
): number {
  const maxPositive = Math.min(
    state.maxPositiveFactor,
    state.maxNegativeFactor,
  );
  const cap = sizeUsd * (impact > 0 ? maxPositive : state.maxNegativeFactor);
  return Math.sign(impact) * Math.min(Math.abs(impact), cap);
}

export function gmxOpeningCostBps(
  state: GmxMarketState,
  trade: { long: boolean; sizeUsd: number },
): number {
  const mid = (state.minPrice + state.maxPrice) / 2;
  const fillPrice = trade.long ? state.maxPrice : state.minPrice;
  const deltaUsd = state.balanceInTokens
    ? (trade.sizeUsd / fillPrice) * mid
    : trade.sizeUsd;
  const current = { long: state.longOiUsd, short: state.shortOiUsd };
  let impact = balanceImpactUsd(
    state,
    current,
    afterTrade(current, trade.long, deltaUsd),
  );
  if (impact < 0 && state.virtualInventoryUsd !== null) {
    const virtual = virtualInterest(state.virtualInventoryUsd);
    const next = afterTrade(virtual, trade.long, deltaUsd);
    impact = Math.min(impact, balanceImpactUsd(state, virtual, next));
  }
  const spreadUsd = (trade.sizeUsd * Math.abs(fillPrice - mid)) / mid;
  const impactCost = -cappedImpactUsd(state, impact, trade.sizeUsd);
  return ((spreadUsd + impactCost) / trade.sizeUsd) * BPS;
}

async function marketTokens(address: string) {
  const [{ markets }, { tokens }, tickers] = await Promise.all([
    getJson(`${GMX_API}/markets`, gmxMarkets),
    getJson(`${GMX_API}/tokens`, gmxTokens),
    getJson(`${GMX_API}/prices/tickers`, gmxTickers),
  ]);
  const sameAddress = (a: string, b: string) =>
    a.toLowerCase() === b.toLowerCase();
  const market = markets.find((m) => sameAddress(address, m.marketToken));
  if (!market) throw new Error(`GMX does not list market ${address}`);
  const { indexToken } = market;
  const token = tokens.find((t) => sameAddress(indexToken, t.address));
  const ticker = tickers.find((t) => sameAddress(indexToken, t.tokenAddress));
  if (!token || !ticker) {
    throw new Error(`GMX has no token or price for ${indexToken}`);
  }
  const scale = 10 ** (USD_DECIMALS - token.decimals);
  return {
    market,
    decimals: token.decimals,
    minPrice: ticker.minPrice / scale,
    maxPrice: ticker.maxPrice / scale,
  };
}

type Tokens = Awaited<ReturnType<typeof marketTokens>>;

function uint(key: string): DataStoreRead {
  return { kind: "uint", key };
}

function stateReads({ market }: Tokens): DataStoreRead[] {
  const m = market.marketToken;
  const collaterals = [market.longToken, market.shortToken];
  const interest = (name: string) =>
    [true, false].flatMap((long) =>
      collaterals.map((c) => uint(dataStoreKey(name, m, c, long))),
    );
  const factor = (name: string) =>
    [true, false].map((positive) => uint(dataStoreKey(name, m, positive)));
  return [
    { kind: "bool", key: dataStoreKey(TOKEN_BALANCE_FLAG) },
    {
      kind: "bytes32",
      key: dataStoreKey("VIRTUAL_TOKEN_ID", market.indexToken),
    },
    ...interest("OPEN_INTEREST_IN_TOKENS"),
    ...interest("OPEN_INTEREST"),
    ...factor("POSITION_IMPACT_FACTOR"),
    ...factor("POSITION_IMPACT_EXPONENT_FACTOR"),
    ...factor("MAX_POSITION_IMPACT_FACTOR"),
  ];
}

function fromFactor(value: bigint = ZERO): number {
  return Number(value) / FACTOR_PRECISION;
}

async function virtualInventory(id: bigint, inTokens: boolean) {
  if (id === ZERO) return null;
  const name = inTokens
    ? "VIRTUAL_INVENTORY_FOR_POSITIONS_IN_TOKENS"
    : "VIRTUAL_INVENTORY_FOR_POSITIONS";
  const key = dataStoreKey(name, id.toString(16));
  const [inventory = ZERO] = await readDataStore([{ kind: "int", key }]);
  return inventory;
}

async function marketState(tokens: Tokens): Promise<GmxMarketState> {
  const [flag = ZERO, virtualId = ZERO, ...rest] =
    await readDataStore(stateReads(tokens));
  const [lt1, lt2, st1, st2, lu1, lu2, su1, su2, ...factors] = rest;
  const [fPos, fNeg, ePos, eNeg, mPos, mNeg] = factors;
  const inTokens = flag !== ZERO;
  const mid = (tokens.minPrice + tokens.maxPrice) / 2;
  const toUsd = (v: bigint = ZERO) =>
    inTokens ? (Number(v) / 10 ** tokens.decimals) * mid : fromFactor(v);
  const sum = (a = ZERO, b = ZERO) => a + b;
  const inventory = await virtualInventory(virtualId, inTokens);
  return {
    minPrice: tokens.minPrice,
    maxPrice: tokens.maxPrice,
    longOiUsd: toUsd(inTokens ? sum(lt1, lt2) : sum(lu1, lu2)),
    shortOiUsd: toUsd(inTokens ? sum(st1, st2) : sum(su1, su2)),
    virtualInventoryUsd: inventory === null ? null : toUsd(inventory),
    balanceInTokens: inTokens,
    positive: { factor: fromFactor(fPos), exponent: fromFactor(ePos) },
    negative: { factor: fromFactor(fNeg), exponent: fromFactor(eNeg) },
    maxPositiveFactor: fromFactor(mPos),
    maxNegativeFactor: fromFactor(mNeg),
  };
}

const gmxMarketState = cachedFor(STATE_TTL_MS, async (address) =>
  marketState(await marketTokens(address)),
);

export async function gmxExecution(
  market: Market,
  trade: { side: TradeSide; sizeUsd: number },
): Promise<Execution> {
  const address = marketAddress(market);
  if (address === null) throw new Error(`GMX lists no ${market} market`);
  const costBps = gmxOpeningCostBps(await gmxMarketState(address), {
    long: trade.side === "buy",
    sizeUsd: trade.sizeUsd,
  });
  return {
    status: "filled",
    slippageBps: costBps,
    slippageUsd: (trade.sizeUsd * costBps) / BPS,
  };
}

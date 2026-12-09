import { entropyRate } from "./entropy";
import { gmxRate } from "./gmx";
import { hyperliquidBook, hyperliquidRate } from "./hyperliquid";
import type { Market, MarketRate } from "./markets";
import {
  type Execution,
  type OrderBook,
  type TradeSide,
  walkBook,
} from "./orderbook";
import {
  dydxBook,
  dydxRate,
  edgexBook,
  edgexRate,
  gainsRate,
  paradexBook,
  paradexRate,
} from "./venues";

export { GMX_MARKETS, GMX_SUBSQUID, gmxAverageRate, recentTradesQuery } from "./gmx";
export { ENTROPY_DEX } from "./entropy";
export { HL_API } from "./hyperliquid";
export { GAINS_VARS_URL } from "./venues";
export { parseMarket } from "./markets";
export type { Market, MarketRate } from "./markets";
export { parseTradeSide } from "./orderbook";
export type { Execution, TradeSide } from "./orderbook";

const CACHE_TTL_MS = 60 * 60 * 1000;
const FAILURE_TTL_MS = 60 * 1000;

type Adapter = (market: Market) => Promise<MarketRate>;

const ADAPTERS: Readonly<Partial<Record<string, Adapter>>> = {
  hyperliquid: hyperliquidRate,
  gains: gainsRate,
  dydx: dydxRate,
  "gmx-v2": gmxRate,
  paradex: paradexRate,
  edgex: edgexRate,
  entropy: entropyRate,
};

const cache = new Map<string, { rate: MarketRate; at: number }>();

function ttl(rate: MarketRate): number {
  return rate.status === "unavailable" ? FAILURE_TTL_MS : CACHE_TTL_MS;
}

export async function marketRate(
  venue: string,
  market: Market,
): Promise<MarketRate> {
  const adapter = ADAPTERS[venue];
  if (!adapter) return { status: "unavailable", reason: "unsupported" };
  const key = `${venue}:${market}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl(hit.rate)) return hit.rate;
  const rate = await adapter(market).catch((err: unknown): MarketRate => {
    console.error("[fee-compare] market rate", venue, market, err);
    return { status: "unavailable", reason: "venue_unreachable" };
  });
  cache.set(key, { rate, at: Date.now() });
  return rate;
}

type BookSource = (symbol: string) => Promise<OrderBook>;

const BOOK_SOURCES: Readonly<Partial<Record<string, BookSource>>> = {
  hyperliquid: hyperliquidBook,
  entropy: hyperliquidBook,
  dydx: dydxBook,
  paradex: paradexBook,
  edgex: edgexBook,
};

export async function marketExecution(
  venue: string,
  rate: MarketRate,
  trade: { side: TradeSide; sizeUsd: number },
): Promise<Execution> {
  if (rate.status !== "listed") return { status: "unlisted" };
  const source = BOOK_SOURCES[venue];
  if (!source) return { status: "unavailable", reason: "not_measured" };
  try {
    return walkBook(await source(rate.symbol), trade.side, trade.sizeUsd);
  } catch (err) {
    console.error("[fee-compare] order book", venue, rate.symbol, err);
    return { status: "unavailable", reason: "venue_unreachable" };
  }
}

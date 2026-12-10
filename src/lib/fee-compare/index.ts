import { entropyRate } from "./entropy";
import { gainsExecution } from "./gains-execution";
import { gmxExecution } from "./gmx-execution";
import { gmxRate } from "./gmx";
import {
  hyperliquidAggregatedBook,
  hyperliquidBook,
  hyperliquidRate,
} from "./hyperliquid";
import type { ListedRate, Market, MarketRate } from "./markets";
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
type BookSources = { full: BookSource; deeper?: BookSource };
type Trade = { side: TradeSide; sizeUsd: number };

const HYPERLIQUID_BOOKS: BookSources = {
  full: hyperliquidBook,
  deeper: hyperliquidAggregatedBook,
};

const BOOK_SOURCES: Readonly<Partial<Record<string, BookSources>>> = {
  hyperliquid: HYPERLIQUID_BOOKS,
  entropy: HYPERLIQUID_BOOKS,
  dydx: { full: dydxBook },
  paradex: { full: paradexBook },
  edgex: { full: edgexBook },
};

type OracleExecution = (symbol: string, trade: Trade) => Promise<Execution>;

const ORACLE_EXECUTIONS: Readonly<Partial<Record<string, OracleExecution>>> = {
  gains: gainsExecution,
  "gmx-v2": gmxExecution,
};

async function walkDeeper(
  venue: string,
  { full, deeper }: BookSources,
  symbol: string,
  trade: Trade,
): Promise<Execution> {
  const fullBook = await full(symbol);
  const execution = walkBook(fullBook, trade.side, trade.sizeUsd);
  if (execution.status !== "too_thin" || deeper === undefined) {
    return execution;
  }
  try {
    const deeperBook = await deeper(symbol);
    return walkBook(deeperBook, trade.side, trade.sizeUsd, fullBook);
  } catch (err) {
    console.error("[fee-compare] deeper order book", venue, symbol, err);
    return execution;
  }
}

const TRANSIENT: ReadonlySet<string> = new Set([
  "venue_unreachable",
  "empty_book",
  "crossed_book",
]);

export async function marketExecution(
  venue: string,
  rate: ListedRate,
  trade: Trade,
): Promise<Execution> {
  const first = await measureExecution(venue, rate, trade);
  if (first.status !== "unavailable" || !TRANSIENT.has(first.reason)) {
    return first;
  }
  return measureExecution(venue, rate, trade);
}

async function measureExecution(
  venue: string,
  rate: ListedRate,
  trade: Trade,
): Promise<Execution> {
  const oracle = ORACLE_EXECUTIONS[venue];
  const sources = BOOK_SOURCES[venue];
  try {
    if (oracle) return await oracle(rate.symbol, trade);
    if (!sources) return { status: "unavailable", reason: "not_measured" };
    return await walkDeeper(venue, sources, rate.symbol, trade);
  } catch (err) {
    console.error("[fee-compare] execution", venue, rate.symbol, err);
    return { status: "unavailable", reason: "venue_unreachable" };
  }
}

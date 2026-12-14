import { z } from "zod";
import { hip3Listings } from "@/lib/hip3-fee-multiplier";
import { decimal, postJson } from "./http";
import { BPS, type Market, type MarketRate, UNLISTED } from "./markets";
import type { OrderBook } from "./orderbook";

export const HL_API = "https://api.hyperliquid.xyz/info";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const SNAPSHOT_TTL_MS = 60 * 60 * 1000;

export type HlListing = {
  dex: string | null;
  symbol: string;
  volume: number;
  feeMultiplier: number;
};

export type HlMarkets = {
  listings: ReadonlyArray<HlListing>;
  failedDexes: ReadonlyArray<string>;
};

export class HlDexUnreadableError extends Error {
  readonly code = "hl_dex_unreadable";

  constructor(readonly dexes: ReadonlyArray<string>) {
    super(`unreadable Hyperliquid dexes: ${dexes.join(", ")}`);
  }
}

function tickerOf(symbol: string): string {
  return symbol.slice(symbol.indexOf(":") + 1);
}

export function resolveHlMarket(
  market: Market,
  { listings, failedDexes }: HlMarkets,
  preferredDex: string | null = null,
): HlListing | null {
  if (preferredDex !== null && failedDexes.includes(preferredDex)) {
    throw new HlDexUnreadableError([preferredDex]);
  }
  const matches = listings.filter((l) => tickerOf(l.symbol) === market);
  const preferred = matches.find(
    (l) => preferredDex !== null && l.dex === preferredDex,
  );
  const native = matches.find((l) => l.dex === null);
  const first = preferred ?? native;
  if (first) return first;
  if (failedDexes.length > 0) throw new HlDexUnreadableError(failedDexes);
  return matches.reduce<HlListing | null>(
    (best, l) => (best === null || l.volume > best.volume ? l : best),
    null,
  );
}

const userFees = z.object({
  userCrossRate: decimal.pipe(z.number().nonnegative()),
  userAddRate: decimal,
});

const perpDexs = z.array(z.object({ name: z.string() }).nullable());

type HlSnapshot = HlMarkets & { fees: z.infer<typeof userFees> };

async function dexListings(dex: string | null): Promise<HlListing[]> {
  const body = dex === null
    ? { type: "metaAndAssetCtxs" }
    : { type: "metaAndAssetCtxs", dex };
  const listings = hip3Listings(await postJson(HL_API, body, z.unknown()));
  if (listings === null) throw new HlDexUnreadableError([dex ?? "native"]);
  return listings.map((l) => ({
    dex,
    symbol: l.name,
    volume: l.volume,
    feeMultiplier: dex === null ? 1 : l.multiplier,
  }));
}

async function hip3Markets(): Promise<HlMarkets> {
  const dexes = await postJson(HL_API, { type: "perpDexs" }, perpDexs);
  const named = dexes.flatMap((d) => (d === null ? [] : [d.name]));
  const settled = await Promise.allSettled(named.map(dexListings));
  const failedDexes = named.filter((_, i) => settled[i].status === "rejected");
  if (failedDexes.length > 0) {
    console.error("[fee-compare] unreadable Hyperliquid dexes", failedDexes);
  }
  const listings = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  return { listings, failedDexes };
}

async function loadSnapshot(): Promise<HlSnapshot> {
  const [fees, native, hip3] = await Promise.all([
    postJson(HL_API, { type: "userFees", user: ZERO_ADDRESS }, userFees),
    dexListings(null),
    hip3Markets(),
  ]);
  return { fees, listings: [...native, ...hip3.listings], failedDexes: hip3.failedDexes };
}

let snapshot: { value: Promise<HlSnapshot>; at: number } | null = null;

function hlSnapshot(): Promise<HlSnapshot> {
  if (snapshot && Date.now() - snapshot.at < SNAPSHOT_TTL_MS) return snapshot.value;
  const value = loadSnapshot();
  const entry = { value, at: Date.now() };
  snapshot = entry;
  value.catch(() => {
    if (snapshot === entry) snapshot = null;
  });
  return value;
}

export async function hyperliquidRate(
  market: Market,
  preferredDex: string | null = null,
): Promise<MarketRate> {
  const { fees, ...markets } = await hlSnapshot();
  const listing = resolveHlMarket(market, markets, preferredDex);
  if (listing === null) return UNLISTED;
  return {
    status: "listed",
    symbol: listing.symbol,
    takerBps: fees.userCrossRate * listing.feeMultiplier * BPS,
    makerBps: fees.userAddRate * listing.feeMultiplier * BPS,
    live: true,
    source: "Hyperliquid fee schedule",
  };
}

const l2Level = z.object({ px: decimal, sz: decimal });
const l2Book = z.object({
  levels: z.tuple([z.array(l2Level), z.array(l2Level)]),
});

const AGGREGATED_SIG_FIGS = 4;

async function fetchL2Book(
  symbol: string,
  nSigFigs: number | null,
): Promise<OrderBook> {
  const body = nSigFigs === null
    ? { type: "l2Book", coin: symbol }
    : { type: "l2Book", coin: symbol, nSigFigs };
  const { levels: [bids, asks] } = await postJson(HL_API, body, l2Book);
  const toLevel = (l: z.infer<typeof l2Level>) => ({ price: l.px, size: l.sz });
  return { bids: bids.map(toLevel), asks: asks.map(toLevel) };
}

export function hyperliquidBook(symbol: string): Promise<OrderBook> {
  return fetchL2Book(symbol, null);
}

export function hyperliquidAggregatedBook(symbol: string): Promise<OrderBook> {
  return fetchL2Book(symbol, AGGREGATED_SIG_FIGS);
}

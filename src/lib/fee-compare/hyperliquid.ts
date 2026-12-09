import { z } from "zod";
import { hip3Listings } from "@/lib/hip3-fee-multiplier";
import { postJson } from "./http";
import { type Market, type MarketRate, UNLISTED } from "./markets";

const HL_API = "https://api.hyperliquid.xyz/info";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const BPS = 10_000;

export type HlListing = {
  dex: string | null;
  symbol: string;
  volume: number;
  feeMultiplier: number;
};

function tickerOf(symbol: string): string {
  return symbol.slice(symbol.indexOf(":") + 1);
}

export function resolveHlMarket(
  market: Market,
  listings: ReadonlyArray<HlListing>,
  preferredDex: string | null = null,
): HlListing | null {
  const matches = listings.filter((l) => tickerOf(l.symbol) === market);
  const preferred = matches.find(
    (l) => preferredDex !== null && l.dex === preferredDex,
  );
  const native = matches.find((l) => l.dex === null);
  const first = preferred ?? native;
  if (first) return first;
  return matches.reduce<HlListing | null>(
    (best, l) => (best === null || l.volume > best.volume ? l : best),
    null,
  );
}

const userFees = z.object({
  userCrossRate: z.coerce.number().nonnegative(),
  userAddRate: z.coerce.number(),
});

const perpDexs = z.array(z.object({ name: z.string() }).nullable());

async function dexListings(dex: string | null): Promise<HlListing[]> {
  const body = dex === null
    ? { type: "metaAndAssetCtxs" }
    : { type: "metaAndAssetCtxs", dex };
  const listings = hip3Listings(await postJson(HL_API, body, z.unknown()));
  if (listings === null) {
    throw new Error(`unreadable Hyperliquid markets for dex ${dex}`);
  }
  return listings.map((l) => ({
    dex,
    symbol: l.name,
    volume: l.volume,
    feeMultiplier: dex === null ? 1 : l.multiplier,
  }));
}

async function hlListing(
  market: Market,
  preferredDex: string | null,
): Promise<HlListing | null> {
  const firstDexes = preferredDex === null ? [null] : [null, preferredDex];
  const first = await Promise.all(firstDexes.map(dexListings));
  const found = resolveHlMarket(market, first.flat(), preferredDex);
  if (found) return found;
  const dexes = await postJson(HL_API, { type: "perpDexs" }, perpDexs);
  const named = dexes.flatMap((d) => (d === null ? [] : [d.name]));
  const hip3 = await Promise.all(named.map(dexListings));
  return resolveHlMarket(market, hip3.flat(), preferredDex);
}

export async function hyperliquidRate(
  market: Market,
  preferredDex: string | null = null,
): Promise<MarketRate> {
  const [fees, listing] = await Promise.all([
    postJson(HL_API, { type: "userFees", user: ZERO_ADDRESS }, userFees),
    hlListing(market, preferredDex),
  ]);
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

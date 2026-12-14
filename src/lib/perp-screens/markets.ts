import { z } from "zod";
import type { PerpMarketsSnapshot } from "@/lib/perp-markets/snapshot-schema";
import { annualisedPct, funding8hPct } from "./funding";
import {
  byText,
  roundSignificant,
  venueCoverage,
  venueCoverageSchema,
  type VenueCoverage,
} from "./funding-arb";

const MIN_INDEXED_VENUES = 2;

const BPS_PER_UNIT = 10_000;
const POOL_SIDES = 2;

const venueKindSchema = z.enum(["cex", "dex"]);
const count = z.number().int().nonnegative();

const coveredTotalSchema = z.object({
  usd: z.number().nonnegative(),
  venueCount: count,
});

const fundingRangeSchema = z.object({
  low8hPct: z.number(),
  high8hPct: z.number(),
  lowAprPct: z.number(),
  highAprPct: z.number(),
  venueCount: count,
});

const marketSummarySchema = z.object({
  symbol: z.string().min(1),
  slug: z.string().min(1),
  venues: z.array(z.string()).min(1),
  aliases: z.array(z.string().min(1)).optional(),
  cexCount: count,
  dexCount: count,
  openInterest: coveredTotalSchema.optional(),
  volume24h: coveredTotalSchema.optional(),
  markUsd: z.number().positive(),
  funding: fundingRangeSchema.optional(),
  tightestSpread: z
    .object({ venue: z.string(), bps: z.number() })
    .optional(),
});

const venueMarketSchema = z.object({
  venue: z.string(),
  kind: venueKindSchema,
  venueSymbol: z.string(),
  stale: z.boolean(),
  markUsd: z.number().positive(),
  book: z.object({ bidUsd: z.number(), askUsd: z.number() }).optional(),
  spreadBps: z.number().optional(),
  openInterestUsd: z.number().optional(),
  openInterestSplit: z
    .object({ longUsd: z.number(), shortUsd: z.number() })
    .optional(),
  volume24hUsd: z.number().optional(),
  funding: z
    .object({
      intervalHours: z.number().positive(),
      rate8hPct: z.number(),
      aprPct: z.number(),
    })
    .optional(),
  carry: z
    .object({
      intervalHours: z.number().positive(),
      longAprPct: z.number(),
      shortAprPct: z.number(),
    })
    .optional(),
});

export const marketsIndexSchema = z.object({
  snapshotAt: z.string(),
  venues: z.array(venueCoverageSchema),
  markets: z.array(marketSummarySchema),
});

export const marketDetailSchema = z.object({
  snapshotAt: z.string(),
  summary: marketSummarySchema,
  venues: z.array(venueCoverageSchema),
  markets: z.array(venueMarketSchema).min(1),
});

export type MarketSummary = z.infer<typeof marketSummarySchema>;
export type VenueMarket = z.infer<typeof venueMarketSchema>;
export type MarketsIndex = z.infer<typeof marketsIndexSchema>;
export type MarketDetail = z.infer<typeof marketDetailSchema>;
export type MarketsExplorer = { index: MarketsIndex; details: MarketDetail[] };

type Market = PerpMarketsSnapshot["markets"][number];

function marketSlug(symbol: string): string {
  return symbol.toLowerCase();
}

export function isIndexedMarket(summary: MarketSummary): boolean {
  return summary.venues.length >= MIN_INDEXED_VENUES;
}

function oneSidedOpenInterestUsd(
  market: Pick<VenueMarket, "openInterestUsd" | "openInterestSplit">,
): number | undefined {
  if (market.openInterestUsd !== undefined) return market.openInterestUsd;
  const split = market.openInterestSplit;
  if (!split) return undefined;
  return (split.longUsd + split.shortUsd) / POOL_SIDES;
}

function spreadBps({ bidUsd, askUsd }: { bidUsd: number; askUsd: number }) {
  const mid = (bidUsd + askUsd) / 2;
  return roundSignificant(((askUsd - bidUsd) / mid) * BPS_PER_UNIT);
}

function holding(market: Market) {
  if (market.funding) {
    return {
      funding: {
        intervalHours: market.funding.intervalHours,
        rate8hPct: roundSignificant(funding8hPct(market.funding)),
        aprPct: roundSignificant(annualisedPct(market.funding)),
      },
    };
  }
  if (!market.carry) return {};
  const { intervalHours, longRate, shortRate } = market.carry;
  const apr = (rate: number) =>
    roundSignificant(annualisedPct({ rate, intervalHours }));
  return {
    carry: {
      intervalHours,
      longAprPct: apr(longRate),
      shortAprPct: apr(shortRate),
    },
  };
}

function toVenueMarket(market: Market, venue: VenueCoverage): VenueMarket {
  const { book, openInterestUsd, openInterestSplit, volume24hUsd } = market;
  return {
    venue: market.venue,
    kind: venue.kind,
    venueSymbol: market.venueSymbol,
    stale: venue.stale,
    markUsd: roundSignificant(market.markUsd),
    ...(book && { book, spreadBps: spreadBps(book) }),
    ...(openInterestUsd !== undefined && {
      openInterestUsd: Math.round(openInterestUsd),
    }),
    ...(openInterestSplit && {
      openInterestSplit: {
        longUsd: Math.round(openInterestSplit.longUsd),
        shortUsd: Math.round(openInterestSplit.shortUsd),
      },
    }),
    ...(volume24hUsd !== undefined && {
      volume24hUsd: Math.round(volume24hUsd),
    }),
    ...holding(market),
  };
}

function coveredTotal(
  markets: readonly VenueMarket[],
  value: (m: VenueMarket) => number | undefined,
) {
  const counted = markets.filter((m) => value(m) !== undefined);
  if (counted.length === 0) return undefined;
  const usd = counted.reduce((sum, m) => sum + (value(m) ?? 0), 0);
  const venueCount = new Set(counted.map((m) => m.venue)).size;
  return { usd: Math.round(usd), venueCount };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function fundingRange(markets: readonly VenueMarket[]) {
  const funded = markets.flatMap((m) => (m.funding ? [m.funding] : []));
  if (funded.length === 0) return undefined;
  const byRate = [...funded].sort((a, b) => a.rate8hPct - b.rate8hPct);
  const low = byRate[0];
  const high = byRate[byRate.length - 1];
  const funders = markets.filter((m) => m.funding).map((m) => m.venue);
  return {
    low8hPct: low.rate8hPct,
    high8hPct: high.rate8hPct,
    lowAprPct: low.aprPct,
    highAprPct: high.aprPct,
    venueCount: new Set(funders).size,
  };
}

function tightestSpread(markets: readonly VenueMarket[]) {
  let best: { venue: string; bps: number } | undefined;
  for (const m of markets) {
    if (m.spreadBps === undefined) continue;
    if (!best || m.spreadBps < best.bps) {
      best = { venue: m.venue, bps: m.spreadBps };
    }
  }
  return best;
}

function venueAliases(slug: string, markets: readonly VenueMarket[]) {
  const renamed = markets
    .map((m) => m.venueSymbol.toLowerCase())
    .filter((name) => !name.startsWith(slug));
  return [...new Set(renamed)].sort(byText);
}

function summarise(
  symbol: string,
  fresh: readonly VenueMarket[],
): MarketSummary {
  const slug = marketSlug(symbol);
  const aliases = venueAliases(slug, fresh);
  const venues = [...new Set(fresh.map((m) => m.venue))].sort(byText);
  const kindOf = new Map(fresh.map((m) => [m.venue, m.kind]));
  const ofKind = (kind: VenueMarket["kind"]) =>
    venues.filter((v) => kindOf.get(v) === kind).length;
  const openInterest = coveredTotal(fresh, oneSidedOpenInterestUsd);
  const volume24h = coveredTotal(fresh, (m) => m.volume24hUsd);
  const funding = fundingRange(fresh);
  const spread = tightestSpread(fresh);
  return {
    symbol,
    slug,
    venues,
    ...(aliases.length > 0 && { aliases }),
    cexCount: ofKind("cex"),
    dexCount: ofKind("dex"),
    ...(openInterest && { openInterest }),
    ...(volume24h && { volume24h }),
    markUsd: roundSignificant(median(fresh.map((m) => m.markUsd))),
    ...(funding && { funding }),
    ...(spread && { tightestSpread: spread }),
  };
}

function byVolume(a: VenueMarket, b: VenueMarket): number {
  return (
    (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1) ||
    byText(a.venue, b.venue) ||
    byText(a.venueSymbol, b.venueSymbol)
  );
}

function toDetail(
  symbol: string,
  markets: VenueMarket[],
  coverage: ReadonlyMap<string, VenueCoverage>,
  snapshotAt: string,
): MarketDetail | null {
  const fresh = markets.filter((m) => !m.stale);
  if (fresh.length === 0) return null;
  const listing = [...new Set(markets.map((m) => m.venue))].sort(byText);
  return {
    snapshotAt,
    summary: summarise(symbol, fresh),
    venues: listing.flatMap((v) => coverage.get(v) ?? []),
    markets: [...markets].sort(byVolume),
  };
}

export function buildMarketsExplorer({
  snapshot,
  now,
}: {
  snapshot: PerpMarketsSnapshot;
  now: Date;
}): MarketsExplorer {
  const venues = venueCoverage(snapshot, now);
  const coverage = new Map(venues.map((v) => [v.venue, v]));
  const bySymbol = new Map<string, VenueMarket[]>();
  for (const market of snapshot.markets) {
    const venue = coverage.get(market.venue);
    if (!venue) continue;
    const previous = bySymbol.get(market.symbol) ?? [];
    bySymbol.set(market.symbol, [...previous, toVenueMarket(market, venue)]);
  }
  const details = [...bySymbol]
    .flatMap(([symbol, markets]) =>
      toDetail(symbol, markets, coverage, snapshot.generatedAt) ?? [],
    )
    .sort((a, b) => byText(a.summary.symbol, b.summary.symbol));
  return {
    index: {
      snapshotAt: snapshot.generatedAt,
      venues,
      markets: details.map((d) => d.summary),
    },
    details,
  };
}

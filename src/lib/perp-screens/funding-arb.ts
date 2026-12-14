import { z } from "zod";
import type { PerpMarketsSnapshot } from "@/lib/perp-markets/snapshot-schema";
import { annualisedPct, funding8hPct } from "./funding";

export const NET_CARRY_HORIZON_DAYS = 7;
export const COST_NOTIONAL_USD = 10_000;
export const VENUE_STALE_AFTER_MS = 3 * 60_000;
export const POOL_MIN_SIDE_OI_USD = 10 * COST_NOTIONAL_USD;

const DAYS_PER_YEAR = 365;
const BPS_PER_PERCENT = 100;
const LEGS_OPENED_AND_CLOSED = 2;
const SIGNIFICANT_DIGITS = 6;

const venueKindSchema = z.enum(["cex", "dex"]);

const fundingQuoteSchema = z.object({
  venue: z.string(),
  kind: venueKindSchema,
  venueSymbol: z.string(),
  basis: z.enum(["funding", "carry"]),
  intervalHours: z.number().positive(),
  funding8hPct: z.number().optional(),
  longAprPct: z.number(),
  shortAprPct: z.number(),
  openInterestUsd: z.number().optional(),
  openInterestSplit: z
    .object({ longUsd: z.number(), shortUsd: z.number() })
    .optional(),
  volume24hUsd: z.number().optional(),
  costBps: z.number().optional(),
});

const legSchema = z.object({ venue: z.string(), venueSymbol: z.string() });

const fundingArbRowSchema = z.object({
  symbol: z.string(),
  pairType: z.enum(["cex-cex", "cex-dex", "dex-dex"]),
  long: legSchema,
  short: legSchema,
  grossAprPct: z.number(),
  roundTripBps: z.number().optional(),
  netAprPct: z.number().optional(),
  venueCount: z.number().int().min(2),
  quotes: z.array(fundingQuoteSchema).min(2),
});

export const venueCoverageSchema = z.object({
  venue: z.string(),
  kind: venueKindSchema,
  stale: z.boolean(),
  asOf: z.string().optional(),
  lastError: z.string().optional(),
});

export const fundingArbScreenSchema = z.object({
  snapshotAt: z.string(),
  horizonDays: z.number().positive(),
  notionalUsd: z.number().positive(),
  costTiers: z.enum(["read", "unavailable"]),
  venues: z.array(venueCoverageSchema),
  rows: z.array(fundingArbRowSchema),
});

export type FundingQuote = z.infer<typeof fundingQuoteSchema>;
export type FundingArbRow = z.infer<typeof fundingArbRowSchema>;
export type PairType = FundingArbRow["pairType"];
export type VenueCoverage = z.infer<typeof venueCoverageSchema>;
export type FundingArbScreen = z.infer<typeof fundingArbScreenSchema>;

export type TradingCost = {
  venue: string;
  symbol: string;
  allInBps: number;
};

type Market = PerpMarketsSnapshot["markets"][number];
type Carry = NonNullable<Market["carry"]>;
type VenueStatus = PerpMarketsSnapshot["venues"][number];
type Pair = { long: FundingQuote; short: FundingQuote; grossAprPct: number };

function isStale(venue: VenueStatus, now: Date): boolean {
  if (venue.stale || !venue.asOf) return true;
  return now.getTime() - Date.parse(venue.asOf) > VENUE_STALE_AFTER_MS;
}

export function venueCoverage(
  snapshot: PerpMarketsSnapshot,
  now: Date,
): VenueCoverage[] {
  return snapshot.venues.map((v) => ({ ...v, stale: isStale(v, now) }));
}

function costKey(venue: string, symbol: string): string {
  return `${venue}\u0000${symbol}`;
}

export function roundSignificant(value: number): number {
  return Number(value.toPrecision(SIGNIFICANT_DIGITS));
}

export function isDeepPool({ openInterestSplit: split }: Market): boolean {
  if (!split) return false;
  return Math.min(split.longUsd, split.shortUsd) >= POOL_MIN_SIDE_OI_USD;
}

function isThinBook({ openInterestUsd }: Market): boolean {
  return (
    openInterestUsd !== undefined && openInterestUsd < POOL_MIN_SIDE_OI_USD
  );
}

export function carryAprPct({ intervalHours, longRate, shortRate }: Carry) {
  const aprOf = (rate: number) =>
    roundSignificant(annualisedPct({ rate, intervalHours }));
  return { longAprPct: aprOf(longRate), shortAprPct: aprOf(shortRate) };
}

function holdingCost(market: Market) {
  if (market.funding) {
    if (isThinBook(market)) return null;
    const apr = roundSignificant(annualisedPct(market.funding));
    return {
      basis: "funding" as const,
      intervalHours: market.funding.intervalHours,
      funding8hPct: roundSignificant(funding8hPct(market.funding)),
      longAprPct: apr,
      shortAprPct: -apr,
    };
  }
  if (!market.carry || !isDeepPool(market)) return null;
  return {
    basis: "carry" as const,
    intervalHours: market.carry.intervalHours,
    ...carryAprPct(market.carry),
  };
}

function toQuote(
  market: Market,
  kind: FundingQuote["kind"],
  costBps: number | undefined,
): FundingQuote | null {
  const holding = holdingCost(market);
  if (!holding) return null;
  return {
    venue: market.venue,
    kind,
    venueSymbol: market.venueSymbol,
    ...holding,
    ...(market.openInterestUsd === undefined
      ? {}
      : { openInterestUsd: Math.round(market.openInterestUsd) }),
    ...(market.openInterestSplit === undefined
      ? {}
      : {
          openInterestSplit: {
            longUsd: Math.round(market.openInterestSplit.longUsd),
            shortUsd: Math.round(market.openInterestSplit.shortUsd),
          },
        }),
    ...(market.volume24hUsd === undefined
      ? {}
      : { volume24hUsd: Math.round(market.volume24hUsd) }),
    ...(costBps === undefined ? {} : { costBps: roundSignificant(costBps) }),
  };
}

function pairTypeOf(long: FundingQuote, short: FundingQuote): PairType {
  if (long.kind !== short.kind) return "cex-dex";
  return long.kind === "cex" ? "cex-cex" : "dex-dex";
}

export function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function byLongCost(a: FundingQuote, b: FundingQuote): number {
  return (
    a.longAprPct - b.longAprPct ||
    byText(a.venue, b.venue) ||
    byText(a.venueSymbol, b.venueSymbol)
  );
}

function widestPair(quotes: readonly FundingQuote[]): Pair | null {
  let best: Pair | null = null;
  for (const long of quotes) {
    for (const short of quotes) {
      if (long.venue === short.venue) continue;
      const grossAprPct = -short.shortAprPct - long.longAprPct;
      if (!best || grossAprPct > best.grossAprPct) {
        best = { long, short, grossAprPct };
      }
    }
  }
  return best;
}

function amortisedCostAprPct(roundTripBps: number): number {
  const costPct = roundTripBps / BPS_PER_PERCENT;
  return (costPct * DAYS_PER_YEAR) / NET_CARRY_HORIZON_DAYS;
}

function legRef({ venue, venueSymbol }: FundingQuote) {
  return { venue, venueSymbol };
}

function toRow(symbol: string, quotes: FundingQuote[]): FundingArbRow | null {
  const sorted = [...quotes].sort(byLongCost);
  const pair = widestPair(sorted);
  if (!pair) return null;
  const { long, short, grossAprPct } = pair;
  const row = {
    symbol,
    pairType: pairTypeOf(long, short),
    long: legRef(long),
    short: legRef(short),
    grossAprPct,
    venueCount: new Set(quotes.map((q) => q.venue)).size,
    quotes: sorted,
  };
  if (long.costBps === undefined || short.costBps === undefined) return row;
  const roundTripBps =
    LEGS_OPENED_AND_CLOSED * (long.costBps + short.costBps);
  return {
    ...row,
    roundTripBps,
    netAprPct: grossAprPct - amortisedCostAprPct(roundTripBps),
  };
}

function quotesBySymbol(
  snapshot: PerpMarketsSnapshot,
  freshKinds: ReadonlyMap<string, FundingQuote["kind"]>,
  costs: readonly TradingCost[] | null,
): Map<string, FundingQuote[]> {
  const costIndex = new Map(
    (costs ?? []).map((c) => [costKey(c.venue, c.symbol), c.allInBps]),
  );
  const grouped = new Map<string, FundingQuote[]>();
  for (const market of snapshot.markets) {
    const kind = freshKinds.get(market.venue);
    if (!kind) continue;
    const cost = costIndex.get(costKey(market.venue, market.symbol));
    const quote = toQuote(market, kind, cost);
    if (!quote) continue;
    const previous = grouped.get(market.symbol) ?? [];
    grouped.set(market.symbol, [...previous, quote]);
  }
  return grouped;
}

export function buildFundingArbScreen({
  snapshot,
  costs,
  now,
}: {
  snapshot: PerpMarketsSnapshot;
  costs: readonly TradingCost[] | null;
  now: Date;
}): FundingArbScreen {
  const venues = venueCoverage(snapshot, now);
  const freshKinds = new Map(
    venues.filter((v) => !v.stale).map((v) => [v.venue, v.kind]),
  );
  const rows = [...quotesBySymbol(snapshot, freshKinds, costs)]
    .flatMap(([symbol, quotes]) => toRow(symbol, quotes) ?? [])
    .sort(
      (a, b) =>
        b.grossAprPct - a.grossAprPct || byText(a.symbol, b.symbol),
    );
  return {
    snapshotAt: snapshot.generatedAt,
    horizonDays: NET_CARRY_HORIZON_DAYS,
    notionalUsd: COST_NOTIONAL_USD,
    costTiers: costs === null ? "unavailable" : "read",
    venues,
    rows,
  };
}

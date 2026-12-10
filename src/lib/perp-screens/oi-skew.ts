import { z } from "zod";
import type { PerpMarketsSnapshot } from "@/lib/perp-markets/snapshot-schema";
import { annualisedPct } from "./funding";
import {
  byText,
  isDeepPool,
  POOL_MIN_SIDE_OI_USD,
  roundSignificant,
  venueCoverage,
  venueCoverageSchema,
} from "./funding-arb";

const paidSideSchema = z.enum(["long", "short", "both", "neither"]);

const poolCarrySchema = z.object({
  intervalHours: z.number().positive(),
  longAprPct: z.number(),
  shortAprPct: z.number(),
  paid: paidSideSchema,
});

const oiSkewRowSchema = z.object({
  symbol: z.string(),
  venue: z.string(),
  venueSymbol: z.string(),
  longUsd: z.number().nonnegative(),
  shortUsd: z.number().nonnegative(),
  longShare: z.number().min(0).max(1),
  skew: z.number().min(-1).max(1),
  carry: poolCarrySchema.optional(),
});

const venueFundingSchema = z.object({
  venue: z.string(),
  venueSymbol: z.string(),
  aprPct: z.number(),
});

const symbolFundingSchema = z.object({
  symbol: z.string(),
  longsPay: z.array(venueFundingSchema),
  shortsPay: z.array(venueFundingSchema),
  nobodyPays: z.array(venueFundingSchema),
});

export const oiSkewScreenSchema = z.object({
  snapshotAt: z.string(),
  minSideUsd: z.number().positive(),
  thinMarkets: z.number().int().nonnegative(),
  venues: z.array(venueCoverageSchema),
  rows: z.array(oiSkewRowSchema),
  fundingBySymbol: z.array(symbolFundingSchema),
});

type PaidSide = z.infer<typeof paidSideSchema>;
export type OiSkewRow = z.infer<typeof oiSkewRowSchema>;
export type VenueFunding = z.infer<typeof venueFundingSchema>;
export type SymbolFunding = z.infer<typeof symbolFundingSchema>;
export type OiSkewScreen = z.infer<typeof oiSkewScreenSchema>;

type Market = PerpMarketsSnapshot["markets"][number];
type Split = NonNullable<Market["openInterestSplit"]>;
type Carry = NonNullable<Market["carry"]>;

function paidSide(longAprPct: number, shortAprPct: number): PaidSide {
  if (longAprPct < 0 && shortAprPct < 0) return "both";
  if (longAprPct < 0) return "long";
  if (shortAprPct < 0) return "short";
  return "neither";
}

function poolCarry({ intervalHours, longRate, shortRate }: Carry) {
  const aprOf = (rate: number) =>
    roundSignificant(annualisedPct({ rate, intervalHours }));
  const longAprPct = aprOf(longRate);
  const shortAprPct = aprOf(shortRate);
  return {
    intervalHours,
    longAprPct,
    shortAprPct,
    paid: paidSide(longAprPct, shortAprPct),
  };
}

function skewRow(market: Market, split: Split): OiSkewRow {
  const { longUsd, shortUsd } = split;
  const total = longUsd + shortUsd;
  return {
    symbol: market.symbol,
    venue: market.venue,
    venueSymbol: market.venueSymbol,
    longUsd: Math.round(longUsd),
    shortUsd: Math.round(shortUsd),
    longShare: roundSignificant(longUsd / total),
    skew: roundSignificant((longUsd - shortUsd) / total),
    ...(market.carry ? { carry: poolCarry(market.carry) } : {}),
  };
}

function byAbsoluteSkew(a: OiSkewRow, b: OiSkewRow): number {
  return (
    Math.abs(b.skew) - Math.abs(a.skew) ||
    b.longUsd + b.shortUsd - (a.longUsd + a.shortUsd) ||
    byText(a.venue, b.venue) ||
    byText(a.venueSymbol, b.venueSymbol)
  );
}

function byVenueSymbol(a: VenueFunding, b: VenueFunding): number {
  return byText(a.venue, b.venue) || byText(a.venueSymbol, b.venueSymbol);
}

function symbolFunding(
  symbol: string,
  markets: readonly Market[],
): SymbolFunding {
  const quotes = markets.flatMap((m) =>
    m.symbol === symbol && m.funding
      ? [
          {
            venue: m.venue,
            venueSymbol: m.venueSymbol,
            aprPct: roundSignificant(annualisedPct(m.funding)),
          },
        ]
      : [],
  );
  const sorted = [...quotes].sort(byVenueSymbol);
  return {
    symbol,
    longsPay: sorted.filter((q) => q.aprPct > 0),
    shortsPay: sorted.filter((q) => q.aprPct < 0),
    nobodyPays: sorted.filter((q) => q.aprPct === 0),
  };
}

export function buildOiSkewScreen({
  snapshot,
  now,
}: {
  snapshot: PerpMarketsSnapshot;
  now: Date;
}): OiSkewScreen {
  const venues = venueCoverage(snapshot, now);
  const fresh = new Set(venues.filter((v) => !v.stale).map((v) => v.venue));
  const markets = snapshot.markets.filter((m) => fresh.has(m.venue));
  const pools = markets.filter((m) => m.openInterestSplit);
  const rows = pools
    .flatMap((m) =>
      m.openInterestSplit && isDeepPool(m)
        ? [skewRow(m, m.openInterestSplit)]
        : [],
    )
    .sort(byAbsoluteSkew);
  const symbols = [...new Set(rows.map((r) => r.symbol))].sort(byText);
  return {
    snapshotAt: snapshot.generatedAt,
    minSideUsd: POOL_MIN_SIDE_OI_USD,
    thinMarkets: pools.length - rows.length,
    venues,
    rows,
    fundingBySymbol: symbols.map((s) => symbolFunding(s, markets)),
  };
}

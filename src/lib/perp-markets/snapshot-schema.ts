import { z } from "zod";

const usd = z.number().nonnegative();
const positiveUsd = z.number().positive();

const venueKindSchema = z.enum(["cex", "dex"]).meta({ id: "VenueKind" });

const fetchErrorCodeSchema = z
  .enum([
    "rate_limited",
    "timeout",
    "upstream_status",
    "decode",
    "unreachable",
  ])
  .meta({ id: "FetchErrorCode" });

const fundingSchema = z
  .object({
    rate: z.number(),
    intervalHours: z.number().positive(),
    nextFundingAt: z.iso.datetime().optional(),
  })
  .strict()
  .meta({ id: "Funding" });

const carrySchema = z
  .object({
    intervalHours: z.number().positive(),
    longRate: z.number(),
    shortRate: z.number(),
  })
  .strict()
  .meta({ id: "Carry" });

const bookTopSchema = z
  .object({
    bidUsd: positiveUsd,
    askUsd: positiveUsd,
  })
  .strict()
  .meta({ id: "BookTop" });

const openInterestSplitSchema = z
  .object({
    longUsd: usd,
    shortUsd: usd,
  })
  .strict()
  .meta({ id: "OpenInterestSplit" });

const marketSchema = z
  .object({
    venue: z.string().min(1),
    symbol: z.string().min(1),
    venueSymbol: z.string().min(1),
    unitsPerContract: z.number().positive(),
    markUsd: positiveUsd,
    book: bookTopSchema.optional(),
    openInterestUsd: usd.optional(),
    openInterestSplit: openInterestSplitSchema.optional(),
    volume24hUsd: usd.optional(),
    funding: fundingSchema.optional(),
    carry: carrySchema.optional(),
  })
  .strict()
  .meta({ id: "Market" });

const venueStatusSchema = z
  .object({
    venue: z.string().min(1),
    kind: venueKindSchema,
    stale: z.boolean(),
    asOf: z.iso.datetime().optional(),
    lastError: fetchErrorCodeSchema.optional(),
  })
  .strict()
  .meta({ id: "VenueStatus" });

export const snapshotSchema = z
  .object({
    version: z.literal(1),
    generatedAt: z.iso.datetime(),
    venues: z.array(venueStatusSchema),
    markets: z.array(marketSchema),
  })
  .strict();

export type PerpMarketsSnapshot = z.infer<typeof snapshotSchema>;

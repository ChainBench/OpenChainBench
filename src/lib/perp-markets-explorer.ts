import { unstable_cache } from "next/cache";
import type { z } from "zod";
import { readCohortSnapshot } from "@/lib/cohort-snapshot";
import {
  perpMarketsSnapshotUrl,
  readPerpMarketsSnapshot,
} from "@/lib/perp-markets/snapshot-source";
import {
  buildMarketsExplorer,
  marketDetailSchema,
  marketsIndexSchema,
  type MarketDetail,
  type MarketsExplorer,
  type MarketsIndex,
} from "@/lib/perp-screens/markets";

export const PERP_MARKETS_INDEX_KEY = "perp-markets-index";

const READ_REVALIDATE_SEC = 300;
const READ_TAGS = ["perp-markets"];

export function perpMarketKey(slug: string): string {
  return `perp-market:${slug}`;
}

export async function fetchPerpMarketsExplorerFresh(
  now: Date = new Date(),
): Promise<MarketsExplorer> {
  const url = perpMarketsSnapshotUrl(process.env);
  const snapshot = await readPerpMarketsSnapshot(url);
  return buildMarketsExplorer({ snapshot, now });
}

export type PerpMarketsBlobErrorCode = "missing" | "decode";

export class PerpMarketsBlobError extends Error {
  readonly code: PerpMarketsBlobErrorCode;

  constructor(
    code: PerpMarketsBlobErrorCode,
    key: string,
    options?: { cause?: unknown },
  ) {
    super(`perp-markets blob ${code}: ${key}`, options);
    this.name = "PerpMarketsBlobError";
    this.code = code;
  }
}

async function readBlob<T>(key: string, schema: z.ZodType<T>): Promise<T> {
  const blob = await readCohortSnapshot<unknown>(key);
  if (!blob) throw new PerpMarketsBlobError("missing", key);
  const parsed = schema.safeParse(blob.data);
  if (!parsed.success) {
    throw new PerpMarketsBlobError("decode", key, { cause: parsed.error });
  }
  return parsed.data;
}

const readIndexCached = unstable_cache(
  () => readBlob(PERP_MARKETS_INDEX_KEY, marketsIndexSchema),
  ["perp-markets-index-v1"],
  { revalidate: READ_REVALIDATE_SEC, tags: READ_TAGS },
);

const readMarketCached = unstable_cache(
  (slug: string) => readBlob(perpMarketKey(slug), marketDetailSchema),
  ["perp-market-v1"],
  { revalidate: READ_REVALIDATE_SEC, tags: READ_TAGS },
);

async function orNull<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof PerpMarketsBlobError && err.code === "missing") {
      return null;
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.warn(`[perp-markets] read failed: ${detail}`);
    return null;
  }
}

export function fetchPerpMarketsIndex(): Promise<MarketsIndex | null> {
  return orNull(readIndexCached);
}

export function fetchPerpMarket(slug: string): Promise<MarketDetail | null> {
  return orNull(() => readMarketCached(slug));
}

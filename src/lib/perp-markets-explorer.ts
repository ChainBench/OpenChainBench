import { unstable_cache } from "next/cache";
import {
  perpMarketsSnapshotUrl,
  readPerpMarketsSnapshot,
} from "@/lib/perp-markets/snapshot-source";
import {
  PERP_SCREEN_REVALIDATE_SEC,
  readScreen,
  readScreenBlob,
  type ScreenRead,
} from "@/lib/perp-screen-read";
import {
  buildMarketsExplorer,
  marketDetailSchema,
  marketsIndexSchema,
  type MarketDetail,
  type MarketsExplorer,
  type MarketsIndex,
  type MarketSummary,
} from "@/lib/perp-screens/markets";

export const PERP_MARKETS_INDEX_KEY = "perp-markets-index";

const READ_LABEL = "perp-markets";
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

const readIndexBlob = unstable_cache(
  () => readScreenBlob(PERP_MARKETS_INDEX_KEY, marketsIndexSchema),
  ["perp-markets-index-v2"],
  { revalidate: PERP_SCREEN_REVALIDATE_SEC, tags: READ_TAGS },
);

const readMarketBlob = unstable_cache(
  (slug: string) => readScreenBlob(perpMarketKey(slug), marketDetailSchema),
  ["perp-market-v2"],
  { revalidate: PERP_SCREEN_REVALIDATE_SEC, tags: READ_TAGS },
);

export function fetchPerpMarketsIndex(
  now: Date = new Date(),
): Promise<ScreenRead<MarketsIndex>> {
  return readScreen(READ_LABEL, readIndexBlob, now);
}

export type PerpMarketLookup =
  | { state: "unlisted" }
  | { state: "alias"; slug: string }
  | {
      state: "listed";
      summary: MarketSummary;
      detail: ScreenRead<MarketDetail>;
    };

function segmentSlug(segment: string): string | null {
  try {
    return decodeURIComponent(segment).toLowerCase();
  } catch (err) {
    if (err instanceof URIError) return null;
    throw err;
  }
}

export async function fetchPerpMarketLookup(
  segment: string,
  now: Date = new Date(),
): Promise<PerpMarketLookup> {
  const slug = segmentSlug(segment);
  if (slug === null) return { state: "unlisted" };
  const index = await fetchPerpMarketsIndex(now);
  if (index.state !== "live" && index.state !== "delayed") {
    return { state: "unlisted" };
  }
  const { markets } = index.screen;
  const summary = markets.find((m) => m.slug === slug);
  if (!summary) {
    const renamed = markets.find((m) => m.aliases?.includes(slug));
    return renamed
      ? { state: "alias", slug: renamed.slug }
      : { state: "unlisted" };
  }
  const detail = await readScreen(
    READ_LABEL,
    () => readMarketBlob(slug),
    now,
  );
  return { state: "listed", summary, detail };
}

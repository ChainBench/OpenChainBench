/**
 * Cross-venue perp trader leaderboard — orchestrator.
 *
 * Fans out to each venue adapter in parallel, merges their normalized
 * rows into one board, and caches the assembled result. One venue being
 * down never fails the board: `allSettled` drops just that venue, and the
 * `venues` list reflects who actually answered this run.
 *
 * Caching: wrapped in `unstable_cache` so the heavy reads (Hyperliquid's
 * ~39 MB blob above all) run at most once per `REVALIDATE_SECONDS`, shared
 * across every request and ISR render — the same pattern the provider
 * cache uses. A production deployment can later front this with a Redis
 * snapshot written by a cron/VPS collector, but live-with-cache is what
 * makes the page self-sufficient (no collector required to render).
 */

import { unstable_cache } from "next/cache";
import type {
  PerpTradersBoard,
  PerpVenueMeta,
  VenueFetcher,
} from "@/types/perp-traders";
import { extended } from "./perp-venues/extended";
import { hyperliquid } from "./perp-venues/hyperliquid";
import { pacifica } from "./perp-venues/pacifica";
import { PERP_ROW_CAP } from "./perp-venues/shared";

/** Live venues, in a stable display order. Adding a venue is importing its
 *  adapter and listing it here. */
const VENUES: VenueFetcher[] = [hyperliquid, extended, pacifica];

/** Venue display names, for metadata/titles built from the live registry
 *  rather than hard-coded in copy. */
export const PERP_VENUE_NAMES = VENUES.map((v) => v.meta.name);

export const REVALIDATE_SECONDS = 600;

async function assembleBoard(): Promise<PerpTradersBoard> {
  const settled = await Promise.allSettled(VENUES.map((v) => v.fetchRows()));

  const rows = [];
  const venues: PerpVenueMeta[] = [];
  for (let i = 0; i < VENUES.length; i++) {
    const r = settled[i];
    if (r.status === "fulfilled" && r.value.length > 0) {
      rows.push(...r.value);
      venues.push(VENUES[i].meta);
    } else if (r.status === "rejected") {
      // Visible in server logs; the board degrades rather than 500s.
      console.error(`[perp-traders] ${VENUES[i].meta.slug} failed:`, r.reason);
    }
  }

  return {
    updatedAt: new Date().toISOString(),
    venues,
    rows,
    rowCapPerVenue: PERP_ROW_CAP,
  };
}

const cached = unstable_cache(assembleBoard, ["perp-traders-v1"], {
  revalidate: REVALIDATE_SECONDS,
  tags: ["perp-traders"],
});

/** The board for the page. Never throws: on total failure returns an empty
 *  board so the page shows its own empty state. */
export async function getPerpTraderBoard(): Promise<PerpTradersBoard> {
  try {
    return await cached();
  } catch {
    return {
      updatedAt: new Date().toISOString(),
      venues: [],
      rows: [],
      rowCapPerVenue: PERP_ROW_CAP,
    };
  }
}

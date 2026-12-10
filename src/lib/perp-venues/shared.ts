/**
 * Helpers shared by the per-venue fetchers behind the cross-venue perp
 * trader leaderboard. Each venue module turns its own API into
 * `PerpTraderRow[]` and then runs the rows through `capRows` so every
 * venue contributes a bounded, trading-only slice to the board.
 */

import {
  PERP_WINDOWS,
  type PerpTraderRow,
  type PerpWindow,
} from "@/types/perp-traders";

/** GET with a hard timeout. Throws on non-2xx or timeout so the
 *  orchestrator's `allSettled` can drop just this venue. */
export async function fetchJson<T>(
  url: string,
  timeoutMs = 20_000,
  init?: RequestInit,
): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      // The board caches at the data layer (see perp-traders.ts); the raw
      // venue reads are intentionally uncached so a cache entry is one
      // coherent snapshot assembled at one time, not a patchwork.
      cache: "no-store",
      headers: {
        "user-agent": "openchainbench-perp-traders/1 (+https://openchainbench.com)",
        accept: "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}

/** Does this row show real trading in at least one window? A row with no
 *  positive volume in any window is account-value drift (spot, vaults,
 *  staking, airdrops, transfers), not a trader, and is dropped. */
export function hasAnyVolume(r: PerpTraderRow): boolean {
  return PERP_WINDOWS.some((w) => (r.volume[w] ?? 0) > 0);
}

/** Rows kept per window, per venue. Single source of truth: the default
 *  for `capRows` and the value the orchestrator reports as
 *  `board.rowCapPerVenue`. */
export const PERP_ROW_CAP = 300;

/**
 * Keep only rows that traded, then cap to the union of the top `perWindow`
 * rows by PnL in each window. A trader who tops the 24h board but not the
 * 30d one is kept for 24h; the union keeps every window's leaders without
 * shipping tens of thousands of rows per venue.
 */
export function capRows(rows: PerpTraderRow[], perWindow = PERP_ROW_CAP): PerpTraderRow[] {
  const traded = rows.filter(hasAnyVolume);
  const keep = new Set<PerpTraderRow>();
  for (const w of PERP_WINDOWS) {
    const ranked = traded
      .filter((r) => (r.volume[w] ?? 0) > 0 && r.pnl[w] !== undefined)
      .sort((a, b) => (b.pnl[w] as number) - (a.pnl[w] as number))
      .slice(0, perWindow);
    for (const r of ranked) keep.add(r);
  }
  return [...keep];
}

/** Parse a numeric string/number defensively; non-finite → undefined so it
 *  reads as "not reported" rather than a misleading 0. */
export function num(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** Assemble a per-window metric from a (window → raw value) map, skipping
 *  windows with no finite value. */
export function windowMetric(
  parts: Partial<Record<PerpWindow, unknown>>,
): Partial<Record<PerpWindow, number>> {
  const out: Partial<Record<PerpWindow, number>> = {};
  for (const w of PERP_WINDOWS) {
    const n = num(parts[w]);
    if (n !== undefined) out[w] = n;
  }
  return out;
}

/**
 * Hyperliquid adapter for the cross-venue perp trader board.
 *
 * Source: the public, no-auth leaderboard blob the venue publishes for
 * its whole account base (~39 MB, ~47k rows). Each row carries per-window
 * performance for day / week / month / allTime, which map straight onto
 * our 24h / 7d / 30d. PnL here is the change in total account value, which
 * also moves with spot, vault and staking balances, not perp-only, so
 * `basis: "account"` (see /hyperliquid/traders). The zero-volume filter in
 * `capRows` removes the rows where that non-perp mix dominates (the famous
 * "+$33M on $0 volume" accounts).
 *
 * Note this covers FOMO, pump.fun and every other Hyperliquid front-end
 * at once: they route into the same book, so their traders are already in
 * these rows (just not attributable to a front-end from the board alone).
 */

import type { PerpTraderRow, VenueFetcher } from "@/types/perp-traders";
import { capRows, fetchJson, num, windowMetric } from "./shared";

const URL = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard";

type Perf = { pnl: string; roi: string; vlm: string };
type Row = {
  ethAddress: string;
  accountValue: string;
  displayName?: string | null;
  windowPerformances: [string, Perf][];
};
type Board = { leaderboardRows: Row[] };

export const hyperliquid: VenueFetcher = {
  meta: { slug: "hyperliquid", name: "Hyperliquid", namespace: "evm", basis: "account" },
  async fetchRows(): Promise<PerpTraderRow[]> {
    // The blob is large; give it room but still bounded.
    const board = await fetchJson<Board>(URL, 30_000);
    const rows: PerpTraderRow[] = [];
    for (const r of board.leaderboardRows ?? []) {
      // Skip a malformed row rather than let one missing address reject the
      // whole fetch — that would drop the board's biggest venue over a
      // single bad record among tens of thousands.
      if (!r?.ethAddress) continue;
      const perf: Record<string, Perf> = {};
      for (const [k, v] of r.windowPerformances ?? []) perf[k] = v;
      const day = perf.day;
      const week = perf.week;
      const month = perf.month;
      rows.push({
        address: r.ethAddress.toLowerCase(),
        venue: "hyperliquid",
        venueName: "Hyperliquid",
        namespace: "evm",
        basis: "account",
        pnl: windowMetric({ "24h": day?.pnl, "7d": week?.pnl, "30d": month?.pnl }),
        volume: windowMetric({ "24h": day?.vlm, "7d": week?.vlm, "30d": month?.vlm }),
        roi: windowMetric({ "24h": day?.roi, "7d": week?.roi, "30d": month?.roi }),
        equity: num(r.accountValue),
        username: r.displayName ?? null,
      });
    }
    return capRows(rows);
  },
};

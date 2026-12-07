/**
 * Extended (x10) adapter.
 *
 * Source: the public `info/leaderboard` endpoint, one call per period
 * (DAY / WEEK / MONTH → 24h / 7d / 30d), each a ranked list keyed by the
 * trader's EVM `wallet`. `pnlCollateral` is the window PnL in USD and
 * `pnlPct` the return; Extended is a perp-native venue so the number is
 * perp PnL, mark-to-market (`basis: "mtm"`). We merge the three periods
 * into one row per wallet.
 */

import type {
  PerpTraderRow,
  PerpWindow,
  VenueFetcher,
} from "@/types/perp-traders";
import { capRows, fetchJson, num } from "./shared";

const BASE = "https://api.starknet.extended.exchange/api/v1/info/leaderboard";
const PERIODS: Record<PerpWindow, string> = { "24h": "DAY", "7d": "WEEK", "30d": "MONTH" };

type Entry = { wallet: string; pnlCollateral: string; pnlPct: string; volume: string };
type Resp = { status: string; data: Entry[] };

export const extended: VenueFetcher = {
  meta: { slug: "extended", name: "Extended", namespace: "evm", basis: "mtm" },
  async fetchRows(): Promise<PerpTraderRow[]> {
    const windows = Object.keys(PERIODS) as PerpWindow[];
    const perWindow = await Promise.all(
      windows.map(async (w) => {
        const resp = await fetchJson<Resp>(`${BASE}?type=PNL&period=${PERIODS[w]}`, 15_000);
        return [w, resp.data ?? []] as const;
      }),
    );

    const byWallet = new Map<string, PerpTraderRow>();
    for (const [w, entries] of perWindow) {
      for (const e of entries) {
        if (!e?.wallet) continue;
        const addr = e.wallet.toLowerCase();
        let row = byWallet.get(addr);
        if (!row) {
          row = {
            address: addr,
            venue: "extended",
            venueName: "Extended",
            namespace: "evm",
            basis: "mtm",
            pnl: {},
            volume: {},
            roi: {},
          };
          byWallet.set(addr, row);
        }
        const pnl = num(e.pnlCollateral);
        const vol = num(e.volume);
        const roi = num(e.pnlPct);
        if (pnl !== undefined) row.pnl[w] = pnl;
        if (vol !== undefined) row.volume[w] = vol;
        if (roi !== undefined) row.roi[w] = roi;
      }
    }
    return capRows([...byWallet.values()]);
  },
};

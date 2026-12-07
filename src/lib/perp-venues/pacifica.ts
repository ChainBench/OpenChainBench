/**
 * Pacifica adapter (Solana namespace).
 *
 * Source: the public `leaderboard` endpoint, one page of 5,000 accounts
 * carrying prebuilt `pnl_1d/7d/30d` and `volume_1d/7d/30d` — an exact
 * match for our three windows. Pacifica is perp-native, mark-to-market
 * (`basis: "mtm"`). Accounts are Solana addresses, so these rows rank in
 * their own namespace and never fold into the EVM board by address.
 *
 * We read the first page only. It is a large sample and `capRows` keeps
 * the top of it per window; full pagination (the `next_cursor` tail) is a
 * later refinement if a leader is found to sit past row 5,000.
 */

import type { PerpTraderRow, VenueFetcher } from "@/types/perp-traders";
import { capRows, fetchJson, num, windowMetric } from "./shared";

const URL = "https://api.pacifica.fi/api/v1/leaderboard";

type Entry = {
  address: string;
  username: string | null;
  pnl_1d: string;
  pnl_7d: string;
  pnl_30d: string;
  equity_current: string;
  volume_1d: string;
  volume_7d: string;
  volume_30d: string;
};
type Resp = { success: boolean; data: Entry[] };

export const pacifica: VenueFetcher = {
  meta: { slug: "pacifica", name: "Pacifica", namespace: "solana", basis: "mtm" },
  async fetchRows(): Promise<PerpTraderRow[]> {
    const resp = await fetchJson<Resp>(URL, 15_000);
    const rows: PerpTraderRow[] = (resp.data ?? [])
      .filter((e) => !!e?.address)
      .map((e) => ({
        address: e.address,
        venue: "pacifica",
        venueName: "Pacifica",
        namespace: "solana" as const,
        basis: "mtm" as const,
        pnl: windowMetric({ "24h": e.pnl_1d, "7d": e.pnl_7d, "30d": e.pnl_30d }),
        volume: windowMetric({ "24h": e.volume_1d, "7d": e.volume_7d, "30d": e.volume_30d }),
        roi: {},
        equity: num(e.equity_current),
        username: e.username ?? null,
      }));
    return capRows(rows);
  },
};

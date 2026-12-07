/**
 * Cross-venue perp-trader leaderboard — shared shape.
 *
 * One board row is a (trader, venue) pair, never a merged identity: each
 * venue is its own account system, and only EVM venues even share an
 * address space, so "the same wallet on two venues" is two rows here. A
 * later "combine duplicates" view can fold EVM rows by address; v1 keeps
 * them distinct because that is the honest default.
 *
 * The comparability problem is handled in two places, not hidden:
 *   - `basis` labels whether a venue's PnL is mark-to-market (includes
 *     unrealized position value) or realized-only (closed trades). The
 *     three launch venues are all `mtm`, so they rank apples-to-apples;
 *     a realized-only venue (GMX, Gains, …) carries the tag so the UI
 *     can mark it rather than silently rank it against a different
 *     number.
 *   - every window stores its own `volume`, so the UI can drop the
 *     "profit on zero trading volume" rows (spot/vault/airdrop drift,
 *     not trading) that dominate the raw venue boards. See
 *     /hyperliquid/traders for why that filter is not optional.
 */

/** The three windows the UI toggles between. Venue fields map onto these. */
export type PerpWindow = "24h" | "7d" | "30d";
export const PERP_WINDOWS: readonly PerpWindow[] = ["24h", "7d", "30d"] as const;

/** What a venue's PnL number actually measures.
 *  - `mtm`: perp PnL marked to market (Extended, Pacifica).
 *  - `realized`: closed-trade PnL only (subgraph venues).
 *  - `account`: change in total account value, which also moves with
 *    spot, vault and staking balances — NOT perp-only (Hyperliquid's
 *    published leaderboard number; see /hyperliquid/traders). */
export type PnlBasis = "mtm" | "realized" | "account";

/** Address space a venue's accounts live in. Only `evm` rows are
 *  cross-venue comparable by address; the others rank in their own
 *  right but never fold together. */
export type PerpNamespace = "evm" | "solana" | "dydx";

/** Per-window numeric field; a window a venue does not report is absent. */
export type PerpWindowMetric = Partial<Record<PerpWindow, number>>;

export type PerpTraderRow = {
  /** Account address in the venue's native namespace (lowercased for evm). */
  address: string;
  /** Venue slug — matches the provider-registry / logo-manifest key. */
  venue: string;
  venueName: string;
  namespace: PerpNamespace;
  basis: PnlBasis;
  /** Net PnL over the window, USD. */
  pnl: PerpWindowMetric;
  /** Traded notional over the window, USD. Drives the zero-volume filter. */
  volume: PerpWindowMetric;
  /** Return over the window, as a fraction (0.1 = +10%). May be absent. */
  roi: PerpWindowMetric;
  /** Current account equity, USD, when the venue exposes it. */
  equity?: number;
  /** Venue-supplied display name, when any (e.g. Pacifica usernames). */
  username?: string | null;
};

export type PerpVenueMeta = {
  slug: string;
  name: string;
  namespace: PerpNamespace;
  basis: PnlBasis;
};

export type PerpTradersBoard = {
  /** ISO timestamp this board was assembled. */
  updatedAt: string;
  /** Venues that actually returned rows this run (a venue that errored or
   *  timed out is simply absent — the board never fails as a whole). */
  venues: PerpVenueMeta[];
  /** Merged rows across all venues, each a (trader, venue) pair. */
  rows: PerpTraderRow[];
  /** How many rows (per window union) each venue was capped to. */
  rowCapPerVenue: number;
};

/** A venue adapter: its metadata plus a fetcher that returns already
 *  normalized, zero-volume-filtered, capped rows. Adding a venue to the
 *  board is implementing one of these and listing it in the orchestrator. */
export type VenueFetcher = {
  meta: PerpVenueMeta;
  fetchRows: () => Promise<PerpTraderRow[]>;
};

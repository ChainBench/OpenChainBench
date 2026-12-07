/**
 * Where a trader's address links out to: the venue's own public account /
 * portfolio tracker where one exists, else a general portfolio tracker for
 * that address space. Lets a reader click any wallet and see its detail
 * ("la page tracker"), and puts the full address in the DOM (href) for
 * crawlers and citations.
 */

import type { PerpNamespace } from "@/types/perp-traders";

/** Per-venue account/portfolio page, keyed by the board's venue slug. */
const BY_VENUE: Record<string, (addr: string) => string> = {
  // Hypurrscan shows a Hyperliquid account's positions, fills and PnL.
  hyperliquid: (a) => `https://hypurrscan.io/address/${a}`,
  // Solana account explorer with holdings and activity.
  pacifica: (a) => `https://solscan.io/account/${a}`,
};

/** Fallback portfolio tracker by address space. */
const BY_NAMESPACE: Record<PerpNamespace, ((addr: string) => string) | null> = {
  // DeBank is the de-facto EVM portfolio tracker.
  evm: (a) => `https://debank.com/profile/${a}`,
  solana: (a) => `https://solscan.io/account/${a}`,
  dydx: null,
};

export function venueExplorerUrl(
  venue: string,
  address: string,
  namespace?: PerpNamespace,
): string | null {
  const byVenue = BY_VENUE[venue];
  if (byVenue) return byVenue(address);
  if (namespace) return BY_NAMESPACE[namespace]?.(address) ?? null;
  return null;
}

/**
 * Read-side helpers shared by /privacy-coins and its two asset pages. Every
 * figure a page prints comes through here from PrivacyHubData, and every
 * "best" is privacy-best-route.ts: a page never names a winner by hand, and
 * prints nothing for a case where no route is ranked.
 */

import { routeFacts, type PrivacyAsset } from "@/data/privacy-routes";
import { rankCohort, type CellRow } from "@/lib/privacy-best-route";
import type { PrivacyHubData } from "@/lib/privacy-hub";

export type Cohort = "no_account" | "account";
export type Kind = "buy" | "sell";

export const ASSET_PAGE: Record<PrivacyAsset, { path: string; name: string; short: string; accent: string }> = {
  XMR: { path: "/privacy-coins/monero", name: "Monero", short: "Monero", accent: "#f26822" },
  ZEC: { path: "/privacy-coins/zcash-shielded", name: "Zcash, shielded", short: "Zcash", accent: "#e5a50a" },
};

export function cellRows(hub: PrivacyHubData | null, asset: string, kind: string, bucket: string, cohort?: Cohort): CellRow[] {
  const rows = hub?.cells[`${asset}|${kind}|${bucket}`] ?? [];
  return cohort ? rows.filter((r) => r.cohort === cohort) : rows;
}

/** The ranked best route of a cell, or null when none meets every condition. */
export function bestOf(hub: PrivacyHubData | null, asset: string, kind: string, bucket: string, cohort: Cohort): CellRow | null {
  return rankCohort(cellRows(hub, asset, kind, bucket, cohort))[0] ?? null;
}

export function rankedCount(hub: PrivacyHubData | null, asset: string, kind: string, bucket: string, cohort: Cohort): number {
  return rankCohort(cellRows(hub, asset, kind, bucket, cohort)).length;
}

/** Routes that returned a price for an asset in 24h, any cell. */
export function quotingRoutes(hub: PrivacyHubData | null, asset?: string): Set<string> {
  const out = new Set<string>();
  for (const [k, rows] of Object.entries(hub?.cells ?? {})) {
    if (asset && !k.startsWith(`${asset}|`)) continue;
    for (const r of rows) if (r.costBps != null) out.add(r.route);
  }
  return out;
}

/** The route with the highest 24h share of priced answers, per asset and
 *  cohort, on the buy side (bench 329 / 330 default view). */
export function mostAvailable(hub: PrivacyHubData | null, asset: string, cohort: Cohort, kind: Kind = "buy") {
  const rows = Object.entries(hub?.availability ?? {})
    .filter(([k, v]) => k.endsWith(`|${asset}|${kind}`) && v.cohort === cohort)
    // A route whose pool is not open (THORChain for XMR) is not on the
    // uptime bench: it answers "halted", which is not a route being up.
    .filter(([k]) => quotingRoutes(hub, asset).has(k.split("|")[0]))
    .map(([k, v]) => ({ route: k.split("|")[0], share: v.share }))
    .sort((a, b) => b.share - a.share || a.route.localeCompare(b.route));
  return rows[0] ?? null;
}

/** Largest trade under 1% all-in, per asset and side (bench 331 / 332).
 *  For a ZEC buy only routes that deliver to the Orchard-only destination
 *  count: a size on a transparent-only route answers another question. */
export function largestUnder1Pct(hub: PrivacyHubData | null, asset: string, kind: Kind = "buy", cohort?: Cohort, anyDestination = false) {
  // anyDestination: the bench's own leader (bench 332 sizes every route).
  const shieldedOnly = asset === "ZEC" && kind === "buy" && !anyDestination;
  const cell = (route: string) => cellRows(hub, asset, kind, "1000").find((r) => r.route === route);
  const delivers = (route: string) => cell(route)?.destinationOk === true;
  // Same rule as benches 331 and 332: every fee known and a real quote.
  const comparable = (route: string) => cell(route)?.feesComplete === true && cell(route)?.indicative === false;
  const rows = Object.entries(hub?.maxSize ?? {})
    .filter(([k, v]) => k.endsWith(`|${asset}|${kind}`) && v.usd > 0)
    .filter(([k]) => comparable(k.split("|")[0]))
    .filter(([k]) => !shieldedOnly || delivers(k.split("|")[0]))
    .map(([k, v]) => ({ route: k.split("|")[0], ...v }))
    .filter((r) => !cohort || (routeFacts(r.route)?.cohort ?? "account") === cohort)
    .sort((a, b) => b.usd - a.usd || a.route.localeCompare(b.route));
  return rows[0] ?? null;
}

/** The routes benches 333 and 334 list (API routes, no listing or book);
 *  kept in step with the generator's latency_bench calls. */
const LATENCY_ROUTES: Record<string, ReadonlySet<string>> = {
  XMR: new Set(["bitcoinvn", "changenow", "exolix", "wagyu", "godex"]),
  ZEC: new Set(["bitcoinvn", "near-intents", "thorchain", "changenow", "godex", "maya"]),
};

/** Fastest quote API at the median, per asset and side (bench 333 / 334). */
export function fastestApi(hub: PrivacyHubData | null, asset: string, kind: Kind = "buy") {
  const top = Object.entries(hub?.latencyMs ?? {})
    .filter(([k]) => k.endsWith(`|${asset}|${kind}`) && (LATENCY_ROUTES[asset]?.has(k.split("|")[0]) ?? false))
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0];
  return top ? { route: top[0].split("|")[0], ms: top[1] } : null;
}

export const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} s` : `${Math.round(v)} ms`);

export function deepestBook(hub: PrivacyHubData | null, asset: string) {
  const top = Object.entries(hub?.depth ?? {})
    .filter(([k, v]) => k.endsWith(`|${asset}`) && v > 0)
    .sort((a, b) => b[1] - a[1])[0];
  return top ? { route: top[0].split("|")[0], usd: top[1] } : null;
}

export function offersFor(hub: PrivacyHubData | null, asset: string, kind: Kind) {
  return Object.entries(hub?.p2pOffers ?? {})
    .filter(([k]) => k.endsWith(`|${asset}|${kind}`))
    .map(([k, v]) => ({ route: k.split("|")[0], count: v }))
    .sort((a, b) => b.count - a.count);
}

export const pct = (bps: number | null | undefined) => {
  if (bps == null) return "–";
  const p = bps / 100;
  return `${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
};
export const share = (x: number) => `${Math.round(x * 1000) / 10}%`;
export const usd = (v: number) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`;
export const routeName = (s: string) => routeFacts(s)?.name ?? s;

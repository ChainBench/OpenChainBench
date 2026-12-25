/**
 * Server-side data for the /privacy-coins hub and its asset pages. Reads
 * the privacy-rails harness (benches 320 to 332) straight from Prometheus, like the
 * prediction-markets hub reads pm-cohort-stats, in one fan-out of instant
 * queries, cached for five minutes.
 *
 * Everything the hub prints is either computed here from those series or
 * read from src/data/privacy-routes.ts (dated, sourced facts). Nothing names
 * a winner by hand: the best route per cell is privacy-best-route.ts applied
 * to the numbers below.
 */

import { unstable_cache } from "next/cache";
import { Prometheus } from "@/lib/prometheus";
import type { CellRow } from "@/lib/privacy-best-route";

export const PRIVACY_ASSETS = ["XMR", "ZEC"] as const;
export const PRIVACY_KINDS = ["buy", "sell"] as const;
export const PRIVACY_AMOUNTS = ["25", "100", "1000", "10000"] as const;
export type PrivacyAssetKey = (typeof PRIVACY_ASSETS)[number];
export type PrivacyKind = (typeof PRIVACY_KINDS)[number];
export type PrivacyAmount = (typeof PRIVACY_AMOUNTS)[number];

export function cellKey(asset: string, kind: string, bucket: string): string {
  return `${asset}|${kind}|${bucket}`;
}

export type ZecAddressRow = {
  route: string;
  transparent: boolean | null;
  orchardOnly: boolean | null;
  uaWithTransparent: boolean | null;
  saplingOnly: boolean | null;
  verdict: boolean | null;
};

export type PrivacyHubData = {
  /** cellKey -> rows, one per route that has any series for the cell. */
  cells: Record<string, CellRow[]>;
  zecAddresses: ZecAddressRow[];
  /** THORChain Monero opening steps; null value = not observed this cycle. */
  thorXmrSteps: Record<string, boolean | null>;
  wrapped: { token: string; asset: string; venue: string; gapBps: number }[];
  /** Max size under 1% cost, by route|asset|kind, and how it was measured. */
  maxSize: Record<string, { usd: number; method: "book" | "ladder" }>;
  refAgeS: Record<string, number>;
  /** Reference mid per asset (USD), the price every cost is measured at. */
  refUSD: Record<string, number>;
  /** Live P2P offers by route|asset|kind (eigenwallet: makers). */
  p2pOffers: Record<string, number>;
  /** Order book depth within 1% of mid, both sides, by route|asset. */
  depth: Record<string, number>;
  /** Share of probes that returned a price, all amounts, 24h, size
   *  refusals left out, by route|asset|kind, with the route's cohort.
   *  Benches 329 and 330. */
  availability: Record<string, { cohort: "no_account" | "account"; share: number }>;
  /** Median quote API latency, ms, 24h, by route|asset|kind. API routes
   *  only (benches 333 and 334); absent for listings and order books. */
  latencyMs: Record<string, number>;
  asOf: string | null;
};

export const THOR_XMR_STEPS: { id: string; label: string }[] = [
  { id: "vault_vote_passed", label: "Vault vote passed" },
  { id: "churn_resumed", label: "Churn resumed" },
  { id: "vault_created", label: "Vault holding XMR created" },
  { id: "halts_lifted", label: "XMR halts lifted" },
  { id: "inbound_address_published", label: "Inbound address published" },
  { id: "pool_available", label: "Pool open" },
];

type Vec = { labels: Record<string, string>; value: number }[];

async function vec(prom: Prometheus, q: string): Promise<Vec> {
  try {
    const res = await prom.query(q);
    if (res.resultType !== "vector") return [];
    return res.result
      .map((r) => ({ labels: r.metric, value: Number(r.value[1]) }))
      .filter((r) => Number.isFinite(r.value));
  } catch (err) {
    console.warn(`privacy-hub query failed: ${err instanceof Error ? err.message : err}`);
    return [];
  }
}

const BY = "route,cohort,asset,kind,bucket";

export async function fetchPrivacyHubFresh(): Promise<PrivacyHubData | null> {
  const url = process.env.PROMETHEUS_URL?.trim();
  if (!url) return null;
  let prom: Prometheus;
  try {
    prom = new Prometheus(url);
  } catch {
    return null;
  }
  const [cost, ok, decisive, fees, dest, ind, ann, reasons, addr, verdict, steps, gaps, maxSize, refAge, last, recent, refPx, offers, depthV, okRoute, decRoute, sizeRoute, latV] =
    await Promise.all([
      vec(prom, `avg by (${BY}) (quantile_over_time(0.50, privacy_route_cost_bps[24h]))`),
      vec(prom, `sum by (${BY}) (increase(privacy_route_probe_total{outcome="ok"}[24h]))`),
      vec(prom, `sum by (${BY}) (increase(privacy_route_probe_total{outcome=~"ok|refused|outage"}[24h]))`),
      vec(prom, `min by (${BY}) (min_over_time(privacy_route_fees_complete[24h]))`),
      vec(prom, `min by (${BY}) (min_over_time(privacy_route_destination_ok[24h]))`),
      vec(prom, `max by (${BY}) (max_over_time(privacy_route_indicative[24h]))`),
      vec(prom, `avg by (${BY}) (avg_over_time(privacy_route_announced_seconds[24h]))`),
      vec(prom, `sum by (${BY},reason) (increase(privacy_route_reason_total[24h]))`),
      vec(prom, `max by (route,kind) (privacy_zec_address_accepted)`),
      vec(prom, `max by (route) (privacy_zec_shielded_verdict)`),
      vec(prom, `max by (step) (privacy_thorchain_xmr_step)`),
      vec(prom, `avg by (token,asset,venue) (privacy_wrapped_gap_bps)`),
      vec(prom, `max by (route,asset,kind,method) (quantile_over_time(0.50, privacy_route_max_size_under_1pct_usd[24h]))`),
      vec(prom, `max by (asset) (privacy_ref_age_seconds)`),
      vec(prom, `max(privacy_last_cycle_timestamp_seconds)`),
      vec(prom, `max by (${BY}) (max_over_time(privacy_route_last_outcome{outcome="ok"}[1h]))`),
      vec(prom, `avg by (asset) (privacy_ref_price_usd)`),
      vec(prom, `max by (route,asset,kind) (privacy_p2p_offers)`),
      vec(prom, `sum by (route,asset) (privacy_book_depth_1pct_usd)`),
      vec(prom, `sum by (route,cohort,asset,kind) (increase(privacy_route_probe_total{outcome="ok"}[24h]))`),
      vec(prom, `sum by (route,cohort,asset,kind) (increase(privacy_route_probe_total{outcome=~"ok|refused|outage"}[24h]))`),
      vec(prom, `sum by (route,cohort,asset,kind) (increase(privacy_route_reason_total{outcome="refused",reason=~"below_minimum|above_maximum"}[24h]))`),
      vec(prom, `1000 * histogram_quantile(0.50, sum by (route,asset,kind,le) (rate(privacy_route_quote_seconds_bucket[24h])))`),
    ]);

  const rowKey = (l: Record<string, string>) => `${l.asset}|${l.kind}|${l.bucket}|${l.route}`;
  const rows = new Map<string, CellRow & { asset: string; kind: string; bucket: string }>();
  const ensure = (l: Record<string, string>) => {
    const k = rowKey(l);
    let r = rows.get(k);
    if (!r) {
      r = {
        route: l.route,
        cohort: l.cohort === "account" ? "account" : "no_account",
        asset: l.asset,
        kind: l.kind,
        bucket: l.bucket,
        costBps: null,
        availability: null,
        feesComplete: null,
        destinationOk: null,
        indicative: false,
        announcedS: null,
        recentOk: false,
        topReason: null,
      };
      rows.set(k, r);
    }
    return r;
  };
  for (const v of cost) ensure(v.labels).costBps = v.value;
  const okMap = new Map(ok.map((v) => [rowKey(v.labels), v.value]));
  // An empty ok vector next to a non-empty decisive one is a failed query,
  // not zero quotes everywhere: leave availability unknown, never 0%.
  const okFailed = ok.length === 0 && decisive.length > 0;
  for (const v of okFailed ? [] : decisive) {
    const r = ensure(v.labels);
    if (v.value > 0) r.availability = (okMap.get(rowKey(v.labels)) ?? 0) / v.value;
  }
  for (const v of fees) ensure(v.labels).feesComplete = v.value >= 1;
  for (const v of dest) ensure(v.labels).destinationOk = v.value >= 1;
  for (const v of ind) ensure(v.labels).indicative = v.value >= 1;
  for (const v of ann) ensure(v.labels).announcedS = v.value;
  for (const v of recent) ensure(v.labels).recentOk = v.value >= 1;
  const best = new Map<string, number>();
  for (const v of reasons) {
    if (v.value <= 0) continue;
    const r = ensure(v.labels);
    const k = rowKey(v.labels);
    if (v.value > (best.get(k) ?? 0)) {
      best.set(k, v.value);
      r.topReason = v.labels.reason ?? null;
    }
  }
  const cells: Record<string, CellRow[]> = {};
  for (const r of rows.values()) {
    const { asset, kind, bucket, ...row } = r;
    (cells[cellKey(asset, kind, bucket)] ??= []).push(row);
  }

  const byRoute = new Map<string, ZecAddressRow>();
  const zr = (route: string) => {
    let x = byRoute.get(route);
    if (!x) {
      x = { route, transparent: null, orchardOnly: null, uaWithTransparent: null, saplingOnly: null, verdict: null };
      byRoute.set(route, x);
    }
    return x;
  };
  for (const v of addr) {
    const x = zr(v.labels.route);
    const yes = v.value >= 1;
    if (v.labels.kind === "transparent") x.transparent = yes;
    if (v.labels.kind === "orchard_only_ua") x.orchardOnly = yes;
    if (v.labels.kind === "ua_with_transparent") x.uaWithTransparent = yes;
    if (v.labels.kind === "sapling_only") x.saplingOnly = yes;
  }
  for (const v of verdict) zr(v.labels.route).verdict = v.value >= 1;

  const thorXmrSteps: Record<string, boolean | null> = {};
  for (const s of THOR_XMR_STEPS) thorXmrSteps[s.id] = null;
  for (const v of steps) thorXmrSteps[v.labels.step] = v.value >= 1;

  const maxSizeMap: PrivacyHubData["maxSize"] = {};
  for (const v of maxSize) {
    const k = `${v.labels.route}|${v.labels.asset}|${v.labels.kind}`;
    const method = v.labels.method === "book" ? "book" : "ladder";
    // Prefer the exact book figure over the ladder lower bound.
    if (!maxSizeMap[k] || method === "book") maxSizeMap[k] = { usd: v.value, method };
  }

  const refAgeS: Record<string, number> = {};
  for (const v of refAge) refAgeS[v.labels.asset] = v.value;
  const ts = last[0]?.value;
  const refUSD: Record<string, number> = {};
  for (const v of refPx) refUSD[v.labels.asset] = v.value;
  const p2pOffers: Record<string, number> = {};
  for (const v of offers) p2pOffers[`${v.labels.route}|${v.labels.asset}|${v.labels.kind}`] = v.value;
  const depth: Record<string, number> = {};
  for (const v of depthV) depth[`${v.labels.route}|${v.labels.asset}`] = v.value;

  const availability: PrivacyHubData["availability"] = {};
  const rk = (l: Record<string, string>) => `${l.route}|${l.asset}|${l.kind}`;
  const okR = new Map(okRoute.map((v) => [rk(v.labels), v.value]));
  // Same definition as benches 329 and 330: a size refusal (below a
  // minimum, above a maximum) is a limit of the amount, not downtime.
  const sizeR = new Map(sizeRoute.map((v) => [rk(v.labels), v.value]));
  const okRouteFailed = okRoute.length === 0 && decRoute.length > 0;
  for (const v of okRouteFailed ? [] : decRoute) {
    const den = v.value - (sizeR.get(rk(v.labels)) ?? 0);
    if (den <= 0) continue;
    availability[rk(v.labels)] = {
      cohort: v.labels.cohort === "account" ? "account" : "no_account",
      share: (okR.get(rk(v.labels)) ?? 0) / den,
    };
  }

  const latencyMs: Record<string, number> = {};
  for (const v of latV) if (v.value > 0) latencyMs[rk(v.labels)] = v.value;

  return {
    cells,
    zecAddresses: [...byRoute.values()].sort((a, b) => a.route.localeCompare(b.route)),
    thorXmrSteps,
    wrapped: gaps
      .map((v) => ({ token: v.labels.token, asset: v.labels.asset, venue: v.labels.venue, gapBps: v.value }))
      .sort((a, b) => a.token.localeCompare(b.token)),
    maxSize: maxSizeMap,
    refAgeS,
    refUSD,
    p2pOffers,
    depth,
    availability,
    latencyMs,
    asOf: ts ? new Date(ts * 1000).toISOString() : null,
  };
}

export const fetchPrivacyHub = unstable_cache(fetchPrivacyHubFresh, ["privacy-hub-v6"], {
  revalidate: 300,
  tags: ["privacy-hub"],
});

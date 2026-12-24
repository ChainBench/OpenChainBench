/**
 * The best-route rule for the privacy-coins hub, as one pure function so it
 * is tested on its own and the page cannot drift from it.
 *
 * A route is eligible for a cell (asset, direction, amount) when:
 *   1. it quoted this amount (a displayed rate only counts when nothing
 *      quoted, and is labelled),
 *   2. it delivers the native asset, and for a ZEC buy an Orchard-only
 *      shielded address,
 *   3. it answered at least 95% of its probes over 24h,
 *   4. every fee is known (a route with an unpublished fee is published
 *      but not comparable),
 *   5. it quoted at least once in the last hour (not down right now).
 * Among eligible routes the cheapest 24h median wins; within 10 bps (0.10
 * percentage point) the faster announced route goes first. Cohorts with and
 * without an account are ranked apart. A recent security incident is shown
 * next to the route and never changes its rank.
 */

export type CellRow = {
  route: string;
  cohort: "no_account" | "account";
  /** 24h median all-in cost, bps; null when the route never quoted. */
  costBps: number | null;
  /** ok / (ok + refused + outage) over 24h; null when never probed. */
  availability: number | null;
  feesComplete: boolean | null;
  destinationOk: boolean | null;
  indicative: boolean;
  announcedS: number | null;
  /** A quote came back within the last hour. A route down right now is
   *  not ranked on the strength of its 24h median. */
  recentOk: boolean;
  /** Most frequent reason for a non-quote in 24h, when there is one. */
  topReason: string | null;
};

export const MIN_AVAILABILITY = 0.95;
export const TIE_BPS = 10;

export type Eligibility = { eligible: true } | { eligible: false; why: string };

export function eligibility(r: CellRow): Eligibility {
  if (r.costBps == null) return { eligible: false, why: r.topReason ? reasonLabel(r.topReason) : "No quote in 24h" };
  if (r.destinationOk === false) return { eligible: false, why: "Does not deliver to this destination" };
  if (r.destinationOk == null) return { eligible: false, why: "Destination not verified" };
  if (r.availability == null || r.availability < MIN_AVAILABILITY) return { eligible: false, why: "Under 95% availability" };
  if (r.feesComplete !== true) return { eligible: false, why: "A fee is unpublished" };
  if (r.indicative) return { eligible: false, why: "Displayed rate, not a quote" };
  if (!r.recentOk) return { eligible: false, why: "No quote in the last hour" };
  return { eligible: true };
}

/** Ranked eligible rows of one cohort, best first. */
export function rankCohort(rows: CellRow[]): CellRow[] {
  const ok = rows.filter((r) => eligibility(r).eligible);
  return ok.sort((a, b) => {
    const d = (a.costBps as number) - (b.costBps as number);
    if (Math.abs(d) < TIE_BPS && a.announcedS != null && b.announcedS != null && a.announcedS !== b.announcedS) {
      return a.announcedS - b.announcedS;
    }
    return d;
  });
}

const REASONS: Record<string, string> = {
  timeout: "Timed out",
  network: "Did not answer",
  http_5xx: "Server error",
  auth_required: "Started asking for a key",
  rate_limited: "Rate limited",
  unexpected_body: "Answered in an unexpected format",
  below_minimum: "Below its minimum",
  above_maximum: "Above its maximum",
  insufficient_liquidity: "Not enough liquidity",
  halted: "Trading halted",
  pair_disabled: "Pair disabled",
  not_listed: "Does not carry this pair",
  address_rejected: "Refused the destination",
  reference_stale: "Reference price stale",
  no_offers: "No offers",
  other: "Refused",
};

export function reasonLabel(code: string): string {
  return REASONS[code] ?? "Refused";
}

export type Condition = { id: string; label: string; ok: boolean | null; detail: string };

/** The five ranking conditions with their state for one route, in order,
 *  so the page shows what a route meets and what it misses rather than a
 *  bare "not ranked". ok=null means unknown (shown as such, not as a pass). */
export function conditions(r: CellRow): Condition[] {
  return [
    {
      id: "quote",
      label: "Quoted this amount",
      ok: r.costBps != null && !r.indicative,
      detail: r.costBps == null ? (r.topReason ? reasonLabel(r.topReason) : "No quote in 24h") : r.indicative ? "Displayed rate only" : "Real quote",
    },
    {
      id: "destination",
      label: "Delivers to this destination",
      ok: r.destinationOk,
      detail: r.destinationOk == null ? "Not verified" : r.destinationOk ? "Yes" : "No",
    },
    {
      id: "availability",
      label: "95% availability, 24h",
      ok: r.availability == null ? null : r.availability >= MIN_AVAILABILITY,
      detail: r.availability == null ? "Not probed" : `${Math.round(r.availability * 1000) / 10}%`,
    },
    {
      id: "fees",
      label: "Every fee known",
      ok: r.feesComplete,
      detail: r.feesComplete == null ? "Unknown" : r.feesComplete ? "Yes" : "A fee is unpublished",
    },
    {
      id: "recent",
      label: "Quoted in the last hour",
      ok: r.recentOk,
      detail: r.recentOk ? "Yes" : "No",
    },
  ];
}

/**
 * Citation helpers shared between the JSON API and the UI buttons. Single
 * source of truth for the headline sentence and quote string that
 * everyone (LLMs, journalists, ourselves) sees.
 */

import type { Benchmark, ProviderResult } from "@/types/benchmark";
import { liveResults, displayResults, belowDisplayFloor } from "@/lib/provider-filters";
import { fmtUnit } from "@/lib/format";
import { nounFor } from "@/lib/row-noun";
import { valueSuffix } from "@/lib/value-window";

/** Minimum measured success rate (in percent, 0-100) for a provider to
 *  contribute to the headline leader claim. Providers with a real
 *  success measurement below this floor are excluded from citation
 *  candidates because an "unreliable but accurate when it works"
 *  outlier should not top the leaderboard: it misleads AI agents citing
 *  the bench and any human reader glancing at the headline. Benches
 *  whose harness does not emit a `success` query default to 100 in the
 *  load path (see materialize/load.ts), so this guard is a no-op for
 *  freshness / gauge-only benches and only bites where the harness
 *  actually measures polling reliability (gas-estimation, RPC
 *  benches). */
export const LEADER_MIN_SUCCESS_PCT = 50;

function clearsSuccessFloor(
  b: Pick<Benchmark, "results" | "expectedN">,
): (r: ProviderResult) => boolean {
  const measured = displayResults(b.results).some(
    (r) =>
      !r.unrankedLabel &&
      !(b.expectedN && r.dataConfidence === "insufficient") &&
      r.successRate != null,
  );
  return (r) => (r.successRate == null ? !measured : r.successRate >= LEADER_MIN_SUCCESS_PCT);
}

function unmeasuredCount(b: Benchmark): number {
  const clears = clearsSuccessFloor(b);
  return displayResults(b.results).filter((r) => !r.unrankedLabel && r.successRate == null && !clears(r)).length;
}

export function fallbackCandidates(
  b: Pick<Benchmark, "results" | "expectedN">,
): ProviderResult[] {
  const clears = clearsSuccessFloor(b);
  return displayResults(b.results).filter((r) => !r.unrankedLabel && (r.successRate != null || clears(r)));
}

export const NO_SUCCESS_FIGURE = "no success figure";
export const SAMPLE_BELOW_FLOOR = "sample below the ranking floor";
export const SUCCESS_BELOW_FLOOR = `success rate below the ${LEADER_MIN_SUCCESS_PCT} % floor`;

export function successFloorReason(r: ProviderResult): string | null {
  if (r.successRate == null) return NO_SUCCESS_FIGURE;
  return r.successRate < LEADER_MIN_SUCCESS_PCT ? SUCCESS_BELOW_FLOOR : null;
}

export function rankedSlugs(b: Benchmark): Set<string> {
  return new Set(rankedCandidates(b).map((r) => r.slug));
}

export function rankedFirst<T extends { slug: string }>(rows: T[], ranked: Set<string>): T[] {
  return [...rows.filter((r) => ranked.has(r.slug)), ...rows.filter((r) => !ranked.has(r.slug))];
}

export function measuredRows(
  b: Pick<Benchmark, "results" | "expectedN" | "zeroIsAValue">,
): ProviderResult[] {
  const zeroAllowed = new Set(
    b.zeroIsAValue
      ? fallbackCandidates(b).filter((r) => r.dataConfidence !== "insufficient")
      : [],
  );
  return b.results.filter(
    (r) => Number.isFinite(r?.ms?.p50) && (r.ms.p50 !== 0 || zeroAllowed.has(r)),
  );
}

const CURRENTLY_UNAVAILABLE = "currently unavailable";

const sampleBelowFloor = (r: ProviderResult) =>
  r.unrankedLabel === "Provisional" || r.dataConfidence === "insufficient";

export function notRankedReason(r: ProviderResult): string {
  if (r.availability === "unavailable") return CURRENTLY_UNAVAILABLE;
  if (sampleBelowFloor(r)) return SAMPLE_BELOW_FLOOR;
  return successFloorReason(r) ?? SAMPLE_BELOW_FLOOR;
}

export function declaredHeading(labels: string[]): string {
  return `Not ranked: ${[...new Set(labels)].join(" · ")}`;
}

export function notRankedHeading(rows: ProviderResult[]): string {
  const measured = rows.filter((r) => r.availability !== "unavailable");
  return notRankedCaption(measured, measured.length < rows.length);
}

export function notRankedCaption(rows: ProviderResult[], unavailable = false): string {
  const found = new Set(rows.map((r) => (sampleBelowFloor(r) ? SAMPLE_BELOW_FLOOR : successFloorReason(r))));
  const reasons = [SAMPLE_BELOW_FLOOR, SUCCESS_BELOW_FLOOR, NO_SUCCESS_FIGURE].filter((s) => found.has(s));
  if (unavailable) reasons.push(CURRENTLY_UNAVAILABLE);
  const lead = unavailable ? "Not ranked" : "Measured, not ranked";
  if (reasons.length === 0) return lead;
  const last = reasons.pop();
  return `${lead}: ${reasons.length > 0 ? `${reasons.join(", ")} or ` : ""}${last}`;
}

/** Provider set used to derive the headline figures. Drops rows whose
 *  per-provider sample-health is "insufficient" (set on the load path
 *  when the bench declares expected_n and the row falls below the 10
 *  percent of expected floor), rows whose measured success rate
 *  sits below the reliability floor, and rows without a success
 *  figure on a bench that measures success. Those rows can still render in
 *  some surfaces with a soft tag, but they must not contribute to the
 *  leader claim shipped to AI agents and journalists via the citable
 *  APIs. Outside chain RPC pages, falls back to the rows the table
 *  shows when every provider is below the reliability floor so a
 *  totally-degraded bench still reports a best-of-bad-options leader
 *  instead of vanishing.
 *
 *  Exported so downstream machine-readable surfaces (`/api/stat`
 *  rankings, `/api/llm-context`, MCP `get_benchmark`, `/api/compare`)
 *  can share the same eligibility rule as `leader()` and stay
 *  internally consistent: a JSON that names Etherscan as leader
 *  should not simultaneously rank Owlracle first in its `rankings`
 *  array. */
export function citationCandidates(b: Benchmark): ProviderResult[] {
  // A row the spec's own rank gate left unranked (`queries.ranked` = 0,
  // shown as Provisional, or a declared unranked member) is published
  // but never a leader: the ledger already skips it, and until this the
  // template ({{best_name}}), /api/stat and the citation did not (Ondo
  // Perps at 0 stddev led perp-funding-stability, 2026-09-21).
  const live = liveResults(b.results).filter((r) => !r.unrankedLabel);
  const clears = clearsSuccessFloor(b);
  const reliable = live.filter(clears);
  // Chain RPC pages do not fall back: crowning a 23 % success endpoint
  // as "the fastest Starknet RPC" in the TL;DR, StatisticalReport and
  // /api/stat is worse than saying nobody cleared the floor. Elsewhere
  // the fallback is the pool the table itself shows (the 5 % display
  // floor), never every live row: a gauge frozen for a month at 0.9 %
  // success was crowned "closest to NAV" while the table excluded it
  // (usdy-nav-basis audit, 2026-09-23).
  const pool =
    reliable.length > 0 ? reliable : rpcChainLabel(b) ? [] : fallbackCandidates(b);
  if (!b.expectedN) return pool;
  return pool.filter((r) => r.dataConfidence !== "insufficient");
}

/** Sorted candidate pool for the machine-readable `rankings` array on
 *  `/api/stat`, MCP, llm-context and any downstream that ranks the
 *  full field. Applies the same reliability + insufficient-sample
 *  filters as `leader()` so a document that names X as leader ranks X
 *  first in its own list. Sort direction honors the bench's
 *  `higherIsBetter` flag.
 *
 *  Ranks on the value alone, deliberately. A bench whose cross-chain
 *  aggregate would otherwise reward an uncontested chain fixes that by
 *  declaring `score_scope: contested_chains` in its spec, which narrows
 *  the value itself (see materialize/load.ts) rather than sorting on a
 *  key the reader cannot see in the column. */
export function rankedCandidates(b: Benchmark): ProviderResult[] {
  return [...citationCandidates(b)].sort((a, c) =>
    b.higherIsBetter ? c.ms.p50 - a.ms.p50 : a.ms.p50 - c.ms.p50,
  );
}

/** Timestamp of the last real measurement, or null when the bench has
 *  no measurement history yet (draft placeholder). Draft benches carry
 *  a wall-clock `lastRunAt` for type safety (Benchmark.lastRunAt is a
 *  non-nullable string), which downstream JSON, JSON-LD and MCP surfaces
 *  would otherwise expose as a real freshness signal to LLM crawlers.
 *  Use this helper on every machine-readable surface.
 *
 *  Accepts any object that carries `status` + `lastRunAt` so the slim
 *  `ProviderAppearance.benchmark` (a Pick of Benchmark) can use it too. */
export function citableAsOf(
  b: Pick<Benchmark, "status" | "lastRunAt">,
): string | null {
  return b.status === "draft" ? null : b.lastRunAt;
}

/** Median value of the benchmark (the field shown in the headline). */
export function fieldValue(b: Benchmark): number | null {
  if (b.status !== "live") return null;
  // Bench-wide aggregate is insufficient: refuse to publish a value
  // (downstream LLM tools and SERP snippets would otherwise quote a
  // number drawn from a wildly undersized field).
  if (b.dataConfidence === "insufficient") return null;
  const sorted = rankedCandidates(b);
  if (sorted.length === 0) return null;
  return sorted[0].ms.p50;
}

/** Who is currently #1 on this benchmark, if any. */
export function leader(b: Benchmark): { name: string; slug: string; value: number } | null {
  if (b.status !== "live") return null;
  if (b.dataConfidence === "insufficient") return null;
  // An all-zero board has no leader: when the Hyperliquid builder-fee feed
  // went to 0 for every frontend (2026-09-24, 14:46 UTC), the headline,
  // /api/stat and three answer pages crowned "Phantom (tied) at $0 across
  // 104 ranked providers". isInsufficient already drops zero rows; the
  // leader must follow it, so those surfaces fall back to their pending
  // wording instead of naming a winner on no data.
  if (isInsufficient(b)) return null;
  const sorted = rankedCandidates(b);
  if (sorted.length === 0) return null;
  return { name: sorted[0].name, slug: sorted[0].slug, value: sorted[0].ms.p50 };
}

/** Every provider tied with the leader on the displayed figure, leader
 *  first, the full set (the headline sentence names at most four and
 *  counts the rest). The comparison is on the displayed figure, not the
 *  raw float: two providers shown as "0" are tied to a reader whatever
 *  the eleventh decimal says. One entry when the top value is unique,
 *  none when there is no leader. Feeds {{best_name}} / {{best_names}},
 *  the headline and the `leaders` field of /api/stat and /api/citable, so
 *  a title, a TL;DR and a JSON record never disagree on who is first
 *  (perp-cost-slope crowned Gains in the title while its body said Gains
 *  and GMX v2 were tied, audit 2026-09-22). */
export function leaders(b: Benchmark): { name: string; slug: string; value: number }[] {
  const top = leader(b);
  if (!top) return [];
  const shown = (v: number) => fmtUnit(v, b.unit);
  const target = shown(top.value);
  return rankedCandidates(b)
    .filter((r) => shown(r.ms.p50) === target)
    .map((r) => ({ name: r.name, slug: r.slug, value: r.ms.p50 }));
}

export function leaderNames(b: Benchmark): string[] {
  return leaders(b).map((l) => l.name);
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** Honest window wording. Delegates to the shared qualifier so the
 *  quotable sentence, the table header, the infobox and the Dataset all
 *  describe the same number the same way. */
function windowSuffix(b: Parameters<typeof valueSuffix>[0]): string {
  return valueSuffix(b);
}

/** Short factual sentence ready to paste into an article. Templated, no LLM. */
/** "Head lag" reads "head lag" mid-sentence, but "RPC latency", "P/F ratio"
 *  and "VAA finalization" keep their acronym: only a leading capital
 *  followed by a lowercase letter is lowered. */
export function metricInSentence(metric: string): string {
  return /^[A-Z][a-z]/.test(metric) ? metric[0].toLowerCase() + metric.slice(1) : metric;
}

/** "Arbitrum" for a chain RPC bench (slug <chain>-rpc, category RPCs),
 *  read from the title patterns the cluster uses; null elsewhere. */
export function rpcChainLabel(b: Pick<Benchmark, "slug" | "category" | "title">): string | null {
  if (b.category !== "RPCs" || !b.slug.endsWith("-rpc") || b.slug === "mev-protect-rpc") return null;
  const m = b.title.match(/free ([^,:]+?) RPC/i) ?? b.title.match(/^([^,:]+?) RPC endpoints/i);
  return m ? m[1] : null;
}

/** The access cohort a Benchmark object holds when it is not the bench's
 *  headline one (the keyed RPC variant), else null. Read from the rows:
 *  every row of one object shares the active tier. */
export function nonHeadlineTier(
  b: Pick<Benchmark, "results" | "dimensions" | "aggregateFilters">,
): string | null {
  const tiers = b.dimensions?.tier ?? [];
  if (tiers.length === 0) return null;
  const own = b.results.find((r) => r.tier)?.tier;
  if (!own) return null;
  const headline = b.aggregateFilters?.tier ?? tiers[0].value;
  return own === headline ? null : own;
}

/** Canonical page path for a Benchmark object: the clean URL for the
 *  headline cohort, `#tier=<t>` for another cohort, so every citation
 *  URL (quote, grounding trace, cite bundle, /api/stat pageUrl) points
 *  at the tab that ranks the rows it quotes while staying one URL for
 *  crawlers (the fragment is not a distinct document; `?tier=` was, and
 *  every keyed link was a link to a duplicate of the canonical page). */
export function benchPath(
  b: Pick<Benchmark, "slug" | "results" | "dimensions" | "aggregateFilters">,
): string {
  const tier = nonHeadlineTier(b);
  return `/benchmarks/${b.slug}${tier ? `#tier=${tier}` : ""}`;
}

export function headlineSentence(b: Benchmark): string {
  const parts = headlineParts(b);
  return parts.claim ? `${parts.claim} ${parts.rest}` : parts.rest;
}

/** The headline sentence split in two: the leader claim ("GAINS posts the
 *  lowest p/f ratio at 1.559x"), which the social cards highlight, and
 *  the qualifier that follows ("(p50, 24h) on <title>."). `claim` is
 *  empty when there is no leader to assert. Joined with one space they
 *  are exactly `headlineSentence`. */
export function headlineParts(b: Benchmark): { claim: string; rest: string } {
  if (b.dataConfidence === "insufficient") {
    return { claim: "", rest: `${b.title}. Insufficient data to assert a leader.` };
  }
  const top = leader(b);
  const chainForFloor = rpcChainLabel(b);
  if (!top && chainForFloor && liveResults(b.results).length > 0) {
    const unmeasured = unmeasuredCount(b);
    const blank = unmeasured > 0 ? `; ${unmeasured} ${unmeasured === 1 ? "endpoint has" : "endpoints have"} no success figure` : "";
    return {
      claim: "",
      rest: `${b.title}. No ${chainForFloor} endpoint ${unmeasured > 0 ? "was measured" : "answered"} above the ${LEADER_MIN_SUCCESS_PCT} % success floor in the last 24h${blank}.`,
    };
  }
  if (!top) {
    // "Nobody is ranked" is not "nothing ran". perp-max-leverage-terms
    // shows four venues and a timestamp from this morning while /api/stat,
    // /api/citable and llms.txt said the bench had never run, and on a
    // board that ranks nobody by design that never corrects itself.
    const measured = liveResults(b.results).length;
    if (measured > 0) {
      return {
        claim: "",
        rest: `${b.title}. ${measured} ${nounFor(b, measured)} measured; none is ranked on this benchmark.`,
      };
    }
    return { claim: "", rest: `${b.title}. Awaiting first run.` };
  }
  const value = fmtUnit(top.value, b.unit);
  // Block-push races. The leader is zero behind itself by construction, so
  // quoting its figure publishes an artifact the page's own methodology
  // disowns, and on a chain where the leader reads tens of milliseconds it
  // publishes a falsehood: a provider that actually arrived first would sit
  // inside the first histogram bucket. The gap to the runner-up is the
  // number that carries information, so the sentence is built from it.
  if (b.slug.endsWith("-rpc-ws")) {
    const m = b.title.match(/private ([A-Za-z0-9 .-]+?) WebSocket/i);
    const wsChain = m ? m[1] : "chain";
    const field = rankedCandidates(b);
    const second = field[1];
    // Since bench-unfiltered-v198 the races publish the share of first
    // pushes, so the leader's figure is the answer itself and the sentence
    // quotes it. The lag wording below stays for a blob still in ms.
    if (b.unit === "pct") {
      const noun = /solana/i.test(wsChain) ? "slots" : "blocks";
      const lead = `${top.name} pushes the most ${wsChain} ${noun} first over WebSocket, ${value} of those it received`;
      return {
        claim: second ? `${lead}; ${second.name} follows at ${fmtUnit(second.ms.p50, b.unit)}` : lead,
        rest: `(24h) across ${field.length} ranked providers.`,
      };
    }
    const inBucket = top.value < 0.5;
    const lead = inBucket
      ? `${top.name} has the lowest median lag behind the first ${wsChain} block push, inside the first histogram bucket`
      : `${top.name} has the lowest median lag behind the first ${wsChain} block push, ${value}`;
    return {
      claim: second
        ? `${lead}; ${second.name} trails at ${fmtUnit(second.ms.p50, b.unit)}`
        : lead,
      rest: `(p50, 24h) across ${field.length} ranked providers.`,
    };
  }
  // Chain RPC pages: the sentence names the entity searchers use ("free
  // public Arbitrum RPC endpoints") and the cohort size, instead of
  // jamming the H1 in as the object. Same string feeds the TL;DR,
  // StatisticalReport, TechArticle, /api/citable and llms.txt.
  const chain = rpcChainLabel(b);
  if (chain) {
    // Same set as the Results table and the endpoints block (display
    // floor), so the four surfaces quote one count.
    const listed = displayResults(b.results).length;
    const ranked = rankedCandidates(b).length;
    const below = listed - ranked;
    // Declared, probed, and answering too rarely to carry a median. They
    // are not in `listed`, so without this the one-endpoint sentence below
    // said "the only endpoint measured" on a chain where three were
    // measured and two answered under 2 % of the time (iotex-rpc,
    // 2026-10-02). "Answering" is the honest verb for what `listed` holds.
    const silent = belowDisplayFloor(b.results).length;
    // The keyed variant of a chain page names its cohort: "API-key
    // Arbitrum RPC endpoints", never "free public".
    const cohort = nonHeadlineTier(b) === "keyed" ? "private (API-key)" : "free public";
    const unmeasured = unmeasuredCount(b);
    const blank = unmeasured > 0 ? `${unmeasured} without a success figure` : "";
    const claim =
      ranked === 1 && listed === 1
        ? silent > 0
          ? `${top.name} is the only one of the ${listed + silent} ${cohort} ${chain} RPC endpoints answering our probes, at ${value}`
          : `${top.name} is the only ${cohort} ${chain} RPC endpoint measured, at ${value}`
        : ranked === 1
          ? `${top.name} is the only one of the ${listed} ${cohort} ${chain} RPC endpoints measured above the ${LEADER_MIN_SUCCESS_PCT} % success floor${unmeasured > 0 ? ` (${unmeasured} ${unmeasured === 1 ? "other has" : "others have"} no success figure)` : ""}, at ${value}`
          : `${top.name} has the lowest median latency of the ${ranked} ${cohort} ${chain} RPC endpoints measured${below > 0 ? ` above the ${LEADER_MIN_SUCCESS_PCT} % success floor (${listed} listed${blank ? `, ${blank}` : ""})` : ""}, ${value}`;
    return { claim, rest: `(p50, 24h, 3 regions).` };
  }
  const verb = b.higherIsBetter ? "leads" : "posts the lowest";
  // A tie is not a win. rpc-reliability had four providers at 0 incidents
  // and the sentence crowned whichever one sorted first: "Tenderly posts
  // the lowest reliability incidents at 0" reads as a ranking over three
  // providers that did exactly as well. Name them all instead; the
  // single-leader wording is untouched when the top value is unique.
  // The qualifier carries the cohort size, the fact that makes the claim
  // checkable, and not the page title (55 to 95 characters that every
  // quoting surface repeated, audit 2026-09-22).
  const ranked = rankedCandidates(b).length;
  const rest = `${windowSuffix(b)} across ${ranked} ranked ${nounFor(b, ranked)}${sliceClause(b)}.`;
  const tied = leaderNames(b);
  if (tied.length > 1) {
    const both = tied.length === 2;
    const allVerb = b.higherIsBetter
      ? both
        ? "both lead on"
        : "all lead on"
      : both
        ? "both post the lowest"
        : "all post the lowest";
    // Four names at most in a sentence meant to be quoted; a bench where
    // everyone reads 0 says how many more share the figure.
    const named = tied.length > 4 ? `${joinNames(tied.slice(0, 4))} and ${tied.length - 4} more` : joinNames(tied);
    return {
      claim: `${named} ${allVerb} ${metricInSentence(b.metric)}, tied at ${value}`,
      rest,
    };
  }
  return {
    claim: `${top.name} ${verb} ${metricInSentence(b.metric)} at ${value}`,
    rest,
  };
}

export const VIEW_DIMENSIONS = ["kind", "bucket", "venue"] as const;

export function sliceLabel(optionLabel: string): string | null {
  const label = optionLabel.trim();
  if (!label || /^all\b/i.test(label)) return null;
  return label.replace(/\s*\(default\)\s*$/i, "");
}

/** The slice a headline figure was measured on, when the default view is a
 *  slice rather than an aggregate.
 *
 *  A bench that declares dimensions answers a different question per tab.
 *  rpc-cost's headline ("Blockmachine posts the lowest monthly cost at $25")
 *  holds for the dapp workload, at ten million requests a month, on the
 *  cheapest paid plan, and for none of the other fourteen cells. That
 *  sentence is what /api/stat, /api/citable and llms.txt hand to an answer
 *  engine, so leaving the slice out publishes the single "cheapest" the
 *  page's own intro says cannot be honest.
 *
 *  A dimension whose first value reads "All ..." is a real aggregate and is
 *  skipped, so a chain- or region-dimensioned bench is unaffected. `tier`
 *  is skipped too: it partitions the provider list rather than the
 *  measurement, and the cohort size is already in the sentence.
 */
function sliceClause(b: Benchmark): string {
  if (b.headlineSlice) return `, ${b.headlineSlice}`;
  const dims = b.dimensions;
  if (!dims) return "";
  const parts: string[] = [];
  for (const key of VIEW_DIMENSIONS) {
    const label = sliceLabel(dims[key]?.[0]?.label ?? "");
    if (label) parts.push(label);
  }
  if (parts.length === 0) return "";
  return `, measured on ${parts.join(", ")}`;
}

/**
 * The headline sentence for a view picked by `kind` or `bucket` (a tab of a
 * dimensioned bench). The metric names the HEADLINE cell ("Monthly cost for
 * 10,000 AI agents"), so headlineSentence on a filtered view put the bot's
 * $0 under "10,000 AI agents" in /api/stat?kind=bot&bucket=large. This one
 * names the view instead, from the dimension labels the page's tabs show.
 */
export function viewHeadlineSentence(b: Benchmark, view: string[]): string {
  const top = leader(b);
  if (!top || b.dataConfidence === "insufficient" || view.length === 0) return headlineSentence(b);
  const ranked = rankedCandidates(b).length;
  const verb = b.higherIsBetter ? "leads" : "posts the lowest figure";
  const priced = b.pricedFromList ? ", from published list prices" : "";
  return `${top.name} ${verb} on the ${view.join(", ")} view at ${fmtUnit(top.value, b.unit)}${windowSuffix(b) ? ` ${windowSuffix(b)}` : ""} across ${ranked} ranked ${nounFor(b, ranked)}${priced}.`;
}

/** View labels for the kind / bucket filters of a request, as the tabs read. */
export function viewLabels(b: Benchmark, filters: { kind?: string; bucket?: string }): string[] {
  const out: string[] = [];
  for (const key of ["kind", "bucket"] as const) {
    const v = filters[key];
    if (!v) continue;
    const label = b.dimensions?.[key]?.find((d) => d.value === v)?.label;
    out.push(label ?? v);
  }
  return out;
}

/** Pasteable attribution string. Standard convention: "<sentence> Source: OpenChainBench (url)". */
export function citationQuote(b: Benchmark, origin: string): string {
  const sentence = headlineSentence(b);
  return `${sentence} Source: OpenChainBench (${origin}${benchPath(b)}).`;
}

/**
 * Canonical "grounding trace" line for LLM extraction. Shipped in three
 * places so a single wording lands everywhere a model, a journalist or a
 * SERP snippet may quote:
 *   1. Visible <p> under the bench H1 (see /benchmarks/[slug]/page.tsx).
 *   2. StatisticalReport JSON-LD description field.
 *   3. /api/llm-context (unchanged, still consumes headlineSentence).
 *
 * Pattern matches what Perplexity, ChatGPT-with-web and Claude cite
 * verbatim: an ISO date anchor, the leader claim, and a "Source:" tail
 * with the exact page URL so the crawler keeps attribution stable when
 * excerpting. Skips the "As of" prefix and the Source tail when the
 * bench has no leader (insufficient / awaiting), because a dated
 * grounding trace with no measurable claim reads like a broken quote to
 * a language model and gets down-weighted.
 */
export function groundingTraceLine(
  b: Benchmark,
  origin: string,
  now: Date = new Date(),
): string {
  const sentence = headlineSentence(b);
  if (b.dataConfidence === "insufficient" || !leader(b)) return sentence;
  // Date the claim by the DATA timestamp (lastRunAt), not render time:
  // a stale bench used to say "As of <today>" on yesterday's numbers,
  // silently masking staleness for answer engines. Render time is only
  // the fallback when the blob carries no timestamp.
  const dataMs = Date.parse(b.lastRunAt ?? "");
  const isoDate = (Number.isFinite(dataMs) ? new Date(dataMs) : now)
    .toISOString()
    .slice(0, 10);
  const url = `${origin}${benchPath(b)}`;
  return `As of ${isoDate}, ${trimTrailingPeriod(sentence)}. Source: OpenChainBench, ${url}.`;
}

/** Structured components of the grounding trace, so a JSX renderer can
 *  wrap the ISO date in a <time dateTime> element while keeping the rest
 *  of the sentence as plain text. Both this helper and
 *  `groundingTraceLine` derive from the same `headlineSentence` +
 *  `leader` primitives so the visible <p>, the schema.org description
 *  and any downstream JSON blob stay word for word identical. Returns
 *  null when the bench has no defensible leader (draft, insufficient,
 *  awaiting): callers should fall back to the plain headline sentence
 *  for those states. */
export type GroundingTraceParts = {
  isoDate: string;
  claim: string;
  url: string;
};

export function groundingTraceParts(
  b: Benchmark,
  origin: string,
  now: Date = new Date(),
): GroundingTraceParts | null {
  if (b.dataConfidence === "insufficient" || !leader(b)) return null;
  const sentence = headlineSentence(b);
  // Same data-timestamp rule as groundingTraceLine above.
  const dataMs = Date.parse(b.lastRunAt ?? "");
  return {
    isoDate: (Number.isFinite(dataMs) ? new Date(dataMs) : now)
      .toISOString()
      .slice(0, 10),
    claim: trimTrailingPeriod(sentence),
    url: `${origin}${benchPath(b)}`,
  };
}

function trimTrailingPeriod(s: string): string {
  return s.endsWith(".") ? s.slice(0, -1) : s;
}

/** Pre-formatted citation strings (Plain / BibTeX / APA) for the page
 *  `<CiteBlock>` and the public JSON endpoints. Computed server-side so
 *  the same canonical wording lands in HTML, in the API, and in whatever
 *  an LLM scrapes. Date is computed from the current request time and
 *  spelled out in ISO so journalists and BibTeX both stay happy. */
export type CiteBundle = {
  plain: string;
  bibtex: string;
  apa: string;
  /** RIS record (Research Information Systems) for Zotero, EndNote,
   *  Mendeley and every academic reference manager that speaks the
   *  format. Same fields as bibtex, RIS field codes: TY (type),
   *  AU (author), TI (title), PY (year), UR (url), Y2 (retrieved
   *  date), ER (end record). Type GEN is the neutral fallback for a
   *  dataset citation — RIS has no "benchmark" type. */
  ris: string;
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function citeBundle(
  b: Pick<Benchmark, "slug" | "title"> & Partial<Pick<Benchmark, "results" | "dimensions" | "aggregateFilters">>,
  origin: string,
  now: Date = new Date(),
): CiteBundle {
  const url = `${origin}${b.results ? benchPath({ slug: b.slug, results: b.results, dimensions: b.dimensions, aggregateFilters: b.aggregateFilters }) : `/benchmarks/${b.slug}`}`;
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const isoDate = `${yyyy}-${mm}-${dd}`;
  const longDate = `${MONTHS[now.getUTCMonth()]} ${now.getUTCDate()}, ${yyyy}`;
  const bibKey = `ocb_${b.slug.replace(/-/g, "_")}`;
  return {
    plain: `OpenChainBench. "${b.title}". Retrieved ${isoDate}. ${url}`,
    bibtex: `@misc{${bibKey},\n  author = {OpenChainBench},\n  title  = {${b.title}},\n  year   = {${yyyy}},\n  url    = {${url}},\n  note   = {Retrieved ${isoDate}}\n}`,
    apa: `OpenChainBench. (${yyyy}). ${b.title}. Retrieved ${longDate}, from ${url}`,
    // RIS records use CRLF line endings by convention (RFC-style),
    // which every consumer we've tested (Zotero 6+, EndNote 20+,
    // Mendeley) accepts either way — using \r\n stays safe.
    ris:
      `TY  - GEN\r\n` +
      `AU  - OpenChainBench\r\n` +
      `TI  - ${b.title}\r\n` +
      `PY  - ${yyyy}\r\n` +
      `UR  - ${url}\r\n` +
      `Y2  - ${isoDate}\r\n` +
      `ER  - \r\n`,
  };
}

/** Compact sparkline (last N points, 24h) for the JSON payload. */
export function sparklineFor(b: Benchmark, providerSlug?: string): number[] {
  const series = b.extras.series24h ?? {};
  const pick = providerSlug && series[providerSlug] ? series[providerSlug] : firstSeries(series);
  // Dense series carry nulls for empty Prom buckets; the citation JSON
  // sparkline stays a plain number array for external consumers.
  return (pick ?? []).filter((v): v is number => v != null);
}

function firstSeries(
  s: Record<string, (number | null)[]>,
): (number | null)[] | null {
  for (const k of Object.keys(s)) {
    const v = s[k];
    if (v && v.length > 0) return v;
  }
  return null;
}

/** Structural subset accepted by `isInsufficient`. Lets the hub card
 *  call this with the slim BenchmarkCardData shape (which omits the
 *  full Benchmark fields the predicate does not read) without breaking
 *  the existing full-Benchmark call sites. */
export type InsufficientCheckInput = {
  editorialStatus: Benchmark["editorialStatus"];
  status: Benchmark["status"];
  results: { ms: { p50: number }; availability?: "live" | "unavailable" }[];
};

/** Lightweight predicate used by hub cards + machine-readable APIs to
 *  decide whether a benchmark should be hidden from leader assertions.
 *  Stricter than the `dataConfidence === "insufficient"` check (which
 *  requires the spec to declare expected_n): also catches editorial
 *  draft state and the cold-start "no live providers" case where the
 *  aggregator returned a placeholder. */
export function isInsufficient(b: InsufficientCheckInput): boolean {
  if (b.editorialStatus !== "live") return true;
  if (b.status !== "live") return true;
  // Note: do NOT key on b.sampleSize === 0. The aggregator loader can
  // fall back to a draft placeholder with sampleSize=0 even when the
  // per-bench loader holds real data, which mass-flagged 25 of 26
  // benches as insufficient on /api/citable while /api/stat returned
  // live values for the same slug. The liveResults length and p50
  // finiteness checks below already catch the genuine empty case.
  // Use isFinite rather than > 0 so deviation benches (where a negative
  // p50 is valid data, e.g. rwa-yield-accuracy reporting -6 bps) are not
  // mis-classified as insufficient.
  const live = b.results.filter(
    (r) => r.availability !== "unavailable" && Number.isFinite(r.ms.p50) && r.ms.p50 !== 0,
  );
  if (live.length === 0) return true;
  return live.every((r) => !Number.isFinite(r.ms.p50));
}

/**
 * Every access cohort of a tier-dimensioned bench as its own citable
 * unit, headline cohort first. The other cohorts are rebuilt from the
 * `tierResults` stash the headline blob carries (rows tagged with their
 * tier), so `leader`, `headlineSentence`, `rankedCandidates` and
 * `benchPath` apply the same gate and the same wording as the tab that
 * ranks them. Empty on benches without `dimensions.tier`, so callers
 * can spread the result into a payload unconditionally.
 *
 * One shape for every machine surface (/api/stat, /api/citable,
 * /api/llm-context, llms.txt, MCP, the page JSON-LD): an agent asked
 * "which private Base RPC is fastest" finds the answer on the public
 * page's record instead of having to know about `#tier=keyed`.
 */
export type CohortView = {
  tier: string;
  label: string;
  /** True for the cohort the clean URL, title and headline describe. */
  headline: boolean;
  /** Benchmark-shaped view of the cohort (results = that cohort's rows). */
  bench: Benchmark;
};

export function cohortViews(b: Benchmark): CohortView[] {
  const tiers = b.dimensions?.tier ?? [];
  if (tiers.length === 0) return [];
  const own = b.results.find((r) => r.tier)?.tier ?? b.aggregateFilters?.tier ?? tiers[0].value;
  const views: CohortView[] = [];
  for (const t of tiers) {
    if (t.value === own) {
      views.push({ tier: t.value, label: t.label, headline: true, bench: b });
      continue;
    }
    const rows = b.tierResults?.[t.value];
    if (!rows || rows.length === 0) continue;
    // A cohort the spec declares `ranked: false` keeps its figures and takes
    // no leader. Without this the bench-282 dedicated cohort, which the spec
    // and its product pages both leave unranked, reached /api/stat, llms.txt
    // and MCP as "Dwellir Unlimited posts the lowest monthly cost ... across
    // 6 ranked providers". Marking every row unranked routes it through the
    // gate citationCandidates already applies, so the sentence becomes
    // "none is ranked" and rankings comes back empty.
    const unranked = t.ranked === false;
    views.push({
      tier: t.value,
      label: t.label,
      headline: false,
      bench: {
        ...b,
        results: rows.map((r) => ({
          ...r,
          tier: t.value,
          ...(unranked ? { unrankedLabel: r.unrankedLabel ?? `${t.label}, not ranked` } : {}),
        })),
        tierResults: undefined,
      },
    });
  }
  return views;
}

export type CohortSummary = {
  tier: string;
  label: string;
  headline: boolean;
  url: string;
  api: string;
  sentence: string;
  leader: { name: string; slug: string; value: number } | null;
  measured: number;
  rankings: Array<{ name: string; slug: string; p50: number; p99: number; successRate: number | null }>;
};

/** Compact, JSON-ready summary of every cohort (see cohortViews). */
export function cohortSummaries(b: Benchmark, origin: string): CohortSummary[] {
  return cohortViews(b).map((v) => {
    const top = leader(v.bench);
    const path = benchPath(v.bench);
    return {
      tier: v.tier,
      label: v.label,
      headline: v.headline,
      url: `${origin}${path}`,
      api: `${origin}/api/stat/${b.slug}${v.headline ? "" : `?tier=${v.tier}`}`,
      sentence: headlineSentence(v.bench),
      leader: top ? { name: top.name, slug: top.slug, value: top.value } : null,
      measured: displayResults(v.bench.results).length,
      rankings: rankedCandidates(v.bench).map((r) => ({
        name: r.name,
        slug: r.slug,
        p50: r.ms.p50,
        p99: r.ms.p99,
        successRate: r.successRate,
      })),
    };
  });
}

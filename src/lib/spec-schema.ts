/**
 * Single source of truth for the benchmark-spec contract.
 *
 * A spec is a self-contained YAML file: editorial metadata + Prometheus
 * queries. Everything that appears on a benchmark page comes from one of
 * these. there are no hidden mocks.
 *
 * The Zod schema below is consumed in three places:
 *   1. The runtime loader (src/lib/spec.ts) parses every YAML through it.
 *   2. `pnpm validate` (scripts/validate-specs.ts) lints all specs in CI.
 *   3. The TypeScript types are derived from the schema and exported so
 *      app code never drifts from the wire format.
 */

import { z } from "zod";

/** Schema-time guard for spec-declared Prometheus URLs. Rejects non-https,
 *  loopback, RFC1918, link-local (incl. AWS/GCP metadata at 169.254.x),
 *  ULA and CGNAT literals.
 *
 *  This is the FIRST line of defense - it blocks obvious bad URLs in PR.
 *  The runtime client (src/lib/prometheus.ts) also DNS-resolves the hostname
 *  before every fetch and rejects if it lands on a private address, so a
 *  hostname that *currently* resolves to a public IP can't get repointed to
 *  169.254.169.254 later without the fetch failing.
 *
 *  Federation context: every contributor declares their own
 *  `prometheus.url` in the YAML (https://<their-prom>.example). Maintainers
 *  do a manual review on PR; this guard plus the runtime DNS check is the
 *  belt-and-suspenders pair. */
function isPublicHttpsUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  // Reject embedded credentials: a contributor could otherwise stuff
  // basic-auth into the YAML that the site would send on every Prom call.
  if (u.username || u.password) return false;
  // URL.hostname preserves brackets for IPv6. Strip them before the
  // private-range tests, otherwise `[::1]`, `[fc00::1]`, `[::ffff:a9fe:a9fe]`
  // (= IPv4-mapped 169.254.169.254 / AWS IMDS) etc. would all pass.
  let host = u.hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || host === "0.0.0.0" || host === "::1" || host === "::") return false;
  if (/^127\./.test(host)) return false;
  if (/^10\./.test(host)) return false;
  if (/^192\.168\./.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (/^169\.254\./.test(host)) return false;
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)) return false; // CGNAT
  if (/^f[cd][0-9a-f]{2}:/.test(host)) return false; // IPv6 ULA
  if (/^fe80:/.test(host)) return false; // IPv6 link-local
  // IPv6 forms that re-encode private v4 addresses.
  if (/^::ffff:/.test(host)) return false; // IPv4-mapped
  if (/^64:ff9b:/.test(host)) return false; // NAT64
  if (/^2002:a9fe:/.test(host)) return false; // 6to4 over 169.254/16
  return true;
}

const slug = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Slug must be lowercase, hyphenated");

/** PromQL. a non-empty string. We don't parse PromQL; that's Prometheus's job. */
const promql = z.string().min(1);
const promMetricName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
export const metricNameRe = (name: string, flags = ""): RegExp =>
  new RegExp(`(?<![\\w:])${name}(?![\\w:])`, flags);
const FEES_VIEWS = ["included", "removed"] as const;
const unrankedLabel = z
  .string()
  .min(1)
  .max(20)
  .regex(/^[A-Za-z0-9 -]+$/, "unranked label: letters, digits, spaces, hyphens");
export type FeesView = (typeof FEES_VIEWS)[number];

const region = z.enum(["us-east", "us-west", "eu-west", "ap-southeast", "sgp", "global"]);

const queries = z
  .object({
    p50: promql.optional(),
    p90: promql.optional(),
    /** Optional fifth quantile, added 2026-10-16. Unlike p50/p90/p99 it is
     *  never load-bearing: a provider whose p95 query returns nothing keeps
     *  its row and simply shows no p95, so adding it to one bench cannot
     *  make a leaderboard shrink. */
    p95: promql.optional(),
    p99: promql.optional(),
    mean: promql.optional(),
    success: promql.optional(),
    sample_size: promql.optional(),
    series: promql.optional(),
    /** Optional 0/1 rank gate. An instant query reading 0 lists the row
     *  as "Provisional" on the ledger: its figures are shown, it takes
     *  no rank and never leads (a harness that publishes a median from a
     *  sample too small to rank, e.g. bench 268's tfq_ranked on the
     *  effective sample size). Absent or 1: ranked as usual. */
    ranked: promql.optional(),
    /** Short-window "is this provider's live feed producing new events
     *  right now" probe. Instant query returning a scalar count > 0 when
     *  fresh events arrived in the past few minutes, 0 when the source
     *  is silent. Distinct from `success` (24h rolling reliability),
     *  which is too slow to move on a 30-60 min outage. Rendered as a
     *  "Feed down" pill + top-of-page banner when 0 and probe_ok
     *  confirms our end is fine. */
    live_activity: promql.optional(),
    /** Optional slot-level companion queries. Solana-native benches set
     *  these to surface slot_delta p50/p99 alongside the ms columns. The
     *  ms numbers are wall-clock derived; slot_delta is the canonical
     *  on-chain measurement and what should be cited in methodology
     *  audits. */
    slot_p50: promql.optional(),
    slot_p99: promql.optional(),
    regions: z
      .array(
        z.object({
          region,
          p50: promql.optional(),
          /** Optional per-region time-series. When present, the chart's
           * region selector lets readers slice the multi-line plot by
           * region. Without this, only the global series renders. */
          series: promql.optional(),
        })
      )
      .optional(),
  })
  .optional();

/** Architectural category. Surfaced as a badge next to the provider
 *  name on the bench detail page + share-card so readers know whether
 *  numbers compare like-for-like. Used heavily on bridge benches where
 *  aggregators (LiFi) and single protocols (Debridge) are inherently
 *  not apples-to-apples on latency. */
export const ProviderType = z.enum([
  "protocol",   // single bridge / single data feed (Debridge, Codex)
  "aggregator", // queries N underlying providers (LiFi, Mobula's aggregator side)
  "intent",     // intent / settlement layer (Mobula intents, Mayan)
  "relay",      // relayer / settlement network (Relay, deBridge solver layer)
]);

/** Network-layer classification used by benches that mix L1 and L2 chains
 *  in the same provider set (e.g. network-fees). Powers the L1/L2/All
 *  toggle pill on the bench page so readers can split the leaderboard
 *  by execution layer without leaving the page. */
export const ProviderLayer = z.enum(["l1", "l2"]);

export const ProviderVenueType = z.enum(["dex", "cex"]);

// Em-dash (—) and en-dash (–) are the classic "AI tells" that hurt our brand
// voice. The site is hand-authored, the YAMLs must read that way too. Plain
// hyphens stay legal because compound words ("head-lag", "L1-finality") need
// them. This refine runs on every copy field below.
const noAiDashes = (s: string) =>
  !s.includes("—") && !s.includes("–");
const noAiDashesMsg =
  "Avoid em or en dashes; use a comma, semicolon, or period instead";

const provider = z.object({
  /** Stable identifier. also used as the metric label. */
  slug,
  /** Display name.
   *
   *  The dash rule applies here too. It was documented as running on "every
   *  copy field" and did not run on this one, so pm-resolution-delay shipped
   *  nine names like "Polymarket — All". A provider name travels to every
   *  surface that lists the provider, which is how one spec put em dashes on
   *  four hub pages. */
  name: z.string().min(1).refine(noAiDashes, noAiDashesMsg),
  /** Optional one-liner shown under the name. */
  /**
   * What this row IS: its architecture, its venue, its scope. Not what it
   * currently reads — the board carries that, and a tag restating it goes
   * stale silently. Bench 275 shipped twenty tags like "$93.9B stablecoin
   * float, dollars arriving", which matched the live signs only because
   * they were written the same day, with Avalanche one small mint from
   * contradicting its own tag (SEO audit 2026-09-23).
   *
   * An order of magnitude as context is fine, qualified: "~$290k pool
   * depth" describes a venue, "$93.9B float" restates a measurement. The
   * rule asks for the tilde.
   */
  tag: z
    .string()
    .refine(
      (t) => !/(?<![~≈])\s*\$\s?\d/.test(t),
      'tag: an exact amount goes stale next to the live column; qualify it ("~$2.8B") or drop it',
    )
    .optional(),
  /** Single-line explanation of how THIS provider's headline value is
   *  computed. Shown as a hover tooltip on the leaderboard row. Keep
   *  short: one sentence, plain English, no PromQL. */
  // Published copy: it is the row's hover tooltip, so the dash rule applies.
  // Six dashes sat in formulas across two specs while validate passed.
  formula: z.string().min(1).max(240).refine(noAiDashes, noAiDashesMsg).optional(),
  /** Public, no-key endpoint URL the harness probes for this provider.
   *  Rendered on the bench page ("Public endpoints measured") because
   *  the searchers who land on the RPC pages want the URL as much as the
   *  latency. Keyed endpoints are NEVER declared here: the refinement
   *  rejects a path or query that looks like a token. `api_key=FREE`
   *  (LeoRPC's public sentinel) is the one allowed query key. */
  endpoint: z
    .string()
    .url()
    .max(200)
    .refine((u) => u.startsWith("https://"), "endpoint: https only")
    .refine(
      (u) =>
        !/[?&](api[_-]?key|apikey|token|key|access[_-]?token)=(?!FREE\b)[A-Za-z0-9._%-]+/i.test(u) &&
        !/\/v2\/[A-Za-z0-9_-]{20,}/.test(u) &&
        !/quiknode\.pro\/[A-Za-z0-9]{16,}/i.test(u) &&
        !/core\.chainstack\.com\/[A-Za-z0-9]{16,}/i.test(u) &&
        !/getblock\.io\/[A-Za-z0-9]{16,}/i.test(u) &&
        !/[a-f0-9]{32,}/i.test(u) &&
        !/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i.test(u),
      "endpoint: looks like a keyed URL (token in path or query); only public no-key endpoints may be declared",
    )
    .optional(),
  /** Optional architectural category. When set, a badge appears next to
   *  the name so readers understand the comparison. */
  type: ProviderType.optional(),
  /** Optional network-layer classification. When set, a bench that mixes
   *  L1 and L2 providers (network-fees) renders an L1/L2/All toggle pill
   *  that filters the ledger by this field. */
  layer: ProviderLayer.optional(),
  venue_type: ProviderVenueType.optional(),
  /** Access cohort this provider belongs to on a bench that declares
   *  `dimensions.tier` (RPC pages: `public` no-key endpoints next to
   *  `keyed` API-key providers). The tier selector partitions the
   *  provider list; each cohort is ranked on its own and never against
   *  the other. Absent = the first declared tier value. */
  tier: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
  /** Declares a cohort member the ranking must not order. The ledger
   *  lists it in an "Unranked · <label>" block below the field with its
   *  companion-panel values, instead of dropping it or badging it
   *  unresponsive. Never ranked, never a leader. Short label, e.g.
   *  "Pre-TGE".
   *
   *  The label covers two different situations and the measured value
   *  survives by default, which is the safe one: on bench 304 CoW, Bebop
   *  and LI.FI are RFQ or relayer rows whose shortfall is measured and
   *  merely not comparable to a router's, and zeroing them published
   *  "0.00 bps" for a venue giving up a hundred. Set
   *  `unranked_hides_value` for the other situation, where no publishable
   *  value exists even though the series does. */
  unranked: unrankedLabel.optional(),
  /** Blanks this row's percentiles instead of publishing them. For an
   *  unranked row whose series exists but whose number must not be read:
   *  perp-pf-ratio's Paradex reads 29.85 off an adapter the spec itself
   *  labels incomplete. Only meaningful alongside `unranked`. */
  unranked_hides_value: z.boolean().default(false),
  /** Tabs on which an `unranked` row IS ranked, as dimension -> values.
   *  For a provider whose headline basket differs from the field's but
   *  whose per-tab figure is like for like: on bench 305 Metastreams prices
   *  only SOL, ETH and BNB, so its pooled "All majors" figure is not
   *  comparable, while its SOL tab figure is. Absent = unranked everywhere. */
  ranked_on: z.record(z.string(), z.array(z.string())).optional(),
  /** Optional secondary metric (e.g. "Chains covered") shown in the table. */
  secondary: z
    .object({ label: z.string(), value: z.string() })
    .optional(),
  queries,
});

const window = z
  .string()
  .regex(/^\d+[smhd]$/, "Window must look like '24h', '1d', '15m', '600s'");

export const Category = z.enum([
  "Aggregators",
  "Bridges",
  "Blockchains",
  "Trading",
  "Wallets",
  "RPCs",
  "NFT APIs",
  "Explorers",
  "RWA",
  "On-ramps",
]);

// Marketing adjectives the editorial rules forbid in copy; a measured claim
// ("fastest ... measured") is fine, these words never are.
// "trusted" and "powerful" are left out on purpose: both occur as plain
// technical verbs and adjectives ("timestamps are never trusted").
const MARKETING = /\b(blisteringly|blazing(ly)?|best-in-class|world-class|revolutionary|lightning-fast|ultra-fast|cutting-edge|game-changing)\b/i;
const noMarketing = (s: string) => !MARKETING.test(s);
const noMarketingMsg = "marketing adjective (blisteringly, blazing, best-in-class, world-class, ...): state the number instead";
// A value placeholder renders its own unit: on a usd bench {{best_p50}}
// becomes "$112.66M", so a literal $ or % in front of it doubles the
// symbol. solana-trading-platform-wars shipped "$$112.66M" in the meta
// description of the site's highest-impression page (1,688 impressions,
// position 6.15) until the 2026-09-22 SEO audit found it.
const DOUBLED_UNIT = /[$€£%]\s*\{\{\s*(best_p50|best_p90|best_p99|p50:|p90:|p99:)/;
const noDoubledUnit = (s: string) => !DOUBLED_UNIT.test(s);
const noDoubledUnitMsg =
  "unit before a value placeholder: {{best_p50}} and {{p50:...}} already render their own unit";
const seoText = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine(noAiDashes, noAiDashesMsg)
    .refine(noMarketing, noMarketingMsg)
    .refine(noDoubledUnit, noDoubledUnitMsg);

export const SpecSchema = z
  .object({
    /* Identity */
    slug,
    number: z.string().regex(/^\d{3}$/, "Number must be a 3-digit string, e.g. \"001\""),
    title: seoText(1, 200),
    /** Optional SEO-tuned page title (browser tab + meta). Falls back to `title`. */
    seo_title: seoText(1, 200).optional(),
    /** Optional SEO-tuned meta description. Tight cap so Google does not
     *  truncate the SERP snippet mid-word (Google cuts around 155-160 chars). */
    // SEO-tight cap is 158 (Google truncates SERP at ~155-160) but enforcement
    // is at the metadata render layer via capDescription. Schema accepts up
    // to 320 so existing copy that intentionally packs long-tail keywords does
    // not fail Zod parse and break the bench page. capDescription trims to 158
    // for the meta tag, so Google still gets a clean snippet either way.
    seo_description: seoText(40, 320).optional(),
    /** Optional SSR-rendered intro paragraph displayed under the H1. Use it
     *  to spell out the exact long-tail phrases visitors search for ("time
     *  to finality", "sub-second finality", etc.) so the page ranks beyond
     *  its short title. */
    seo_intro: seoText(40, 2000).optional(),
    /** Optional warning callout rendered as a visible card right under
     *  the H1, BEFORE the leaderboard. Use when the metric is easy to
     *  misread — e.g. on benches where "lower is better" hides a
     *  fundamental trade-off (gas oracle inclusion-confidence oracles
     *  show larger gaps by design). Kept short so it can be read at a
     *  glance; expand the long version in seo_intro / FAQ. */
    disclaimer: seoText(20, 500).optional(),
    /** Optional FAQ section. Each pair generates a FAQPage JSON-LD entry +
     *  a visible block on the page. Capped at 12 entries to keep the page
     *  reasonable. */
    /** Providers audited and NOT listed, with the reason (key-gated,
     *  paid tier, region-blocked, delisted for reliability). Answers the
     *  "<chain> rpc provider" searcher who expects a name the table does
     *  not show. Names and reason codes only: a URL here is refused, so a
     *  keyed endpoint can never ride in through this field. */
    excluded_providers: z
      .array(
        z.object({
          name: z.string().min(1).max(60).refine((v) => !/:\/\//.test(v), "excluded_providers.name: no URL"),
          reason: seoText(3, 160).refine((v) => !/:\/\/|api[_-]?key=/i.test(v), "excluded_providers.reason: no URL, no key"),
          since: z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/).optional(),
        }),
      )
      .max(20)
      .optional(),
    faq: z
      .array(
        z.object({
          q: seoText(1, 200),
          // Google FAQPage rich result caps answer text at ~999 chars; longer
          // answers silently drop from the rich result.
          a: seoText(1, 999),
        })
      )
      .max(12)
      .optional(),
    /** Optional per-chain or per-provider explainer blocks. Renders as
     *  H2-anchored sections below the main chart, one per slug. Each body
     *  is template-resolved so {{p50:slug}}, {{name:slug}} placeholders
     *  pick up live Prom data. Used on Blockchains-category benches to
     *  win long-tail "X chain finality time" queries that each map to
     *  a stable on-page anchor (#ethereum, #solana, ...). */
    per_chain_explainer: z
      .array(
        z.object({
          slug: z.string().min(1).max(50),
          h2: z.string().min(1).max(200).refine(noAiDashes, noAiDashesMsg),
          body: z.string().min(1).max(1000).refine(noAiDashes, noAiDashesMsg),
        })
      )
      .max(30)
      .optional(),
    subtitle: seoText(1, 400),
    category: Category,
    status: z.enum(["live", "draft"]).default("live"),

    /* Metric */
    metric: z.string().min(1).max(100),
    /** ms / s for latencies; pct for fees as percent of notional; bps for basis points; slots for Solana slot delta. */
    unit: z.enum(["ms", "s", "sec", "pct", "bps", "bp", "count", "slots", "usd", "gwei", "x", "sol"]),
    /** True when bigger numbers are better (coverage, count). Default false:
     * latency, fees, drift. every existing bench is "lower is better". */
    higher_is_better: z.boolean().default(false),

    /**
     * What one row IS, for the sentences that name the cohort. Defaults to
     * provider / providers, which is right for an RPC or data-API bench and
     * wrong for a bench whose rows are chains, venues or apps.
     *
     * It matters more than it looks: the noun lands in the quotable TL;DR
     * (`data-llm-canonical`), the StatisticalReport JSON-LD, /api/stat,
     * /api/citable, llms.txt, the Results heading, the table caption and
     * the infobox. Bench 273 shipped "across 41 ranked providers" about a
     * board of chains, which is the one sentence the page marks for an
     * answer engine to quote (SEO audit 2026-09-23).
     */
    /**
     * The clause the citable headline appends for the headline cell, in place
     * of the dimension labels. The pricing benches label their default size
     * "Medium size", which is a picker label, and "measured on" misdescribes
     * a calculation from list prices (SEO audit 2026-10-30): "measured on AI
     * agents, 50 transactions each, Medium size" reached /api/stat, citable
     * and llms.txt. Starts with a comma-free phrase; rendered as ", <slice>".
     */
    headline_slice: z.string().min(8).max(140).optional(),

    row_noun: z
      .object({
        one: z.string().min(1).max(24),
        many: z.string().min(1).max(24),
      })
      .strict()
      .optional(),

    /* Editorial copy */
    // Schema accepts up to schema.org's Dataset description ceiling (5000) so
    // existing rich abstracts do not fail Zod parse and break the bench page.
    // Google's Rich Results validator caps the field at ~1000 chars, so the
    // JSON-LD render path runs the abstract through capDescription(990) before
    // emitting it. Plain prose readers see the full 4000 in the page body.
    abstract: seoText(40, 4000),
    methodology: z.array(seoText(1, 500)).min(1).max(40),
    findings: z.array(seoText(1, 500)).max(40).default([]),
    source: z.url(),

    /* Per-bench expected sample count over the measurement window.
     * Powers the sample-health badge on bench pages: low-cadence
     * benches like perp-funding legitimately publish 3 samples per 24h,
     * so a flat n threshold would falsely flag them as broken. By
     * declaring expected_n in the YAML, the page computes
     * health = sampleSize / expected_n per provider and tags rows
     * below 50 percent as "low sample" or hides rankings below 10
     * percent as "insufficient". Roughly equals
     * cadence_per_minute * window_minutes * routes_per_provider.
     * Optional. Benches without expected_n behave as before (no badge). */
    expected_n: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Expected sample count per provider over the bench's measurement window. Used to badge undersized samples on the page. Roughly cadence_per_minute * window_minutes * routes_per_provider."),
    /* expected_n on a dimension tab. expected_n counts what a provider
     * gathers across every value of the dimension, so a tab that keeps one
     * value (one asset of nine) holds a fraction of it, and a provider on
     * a slow quota dropped below the 10 percent floor and out of the tab
     * while it was healthy on the main view. Falls back to expected_n. */
    expected_n_per_tab: z
      .number()
      .int()
      .positive()
      .optional()
      .describe("Expected sample count per provider on a single dimension tab. Defaults to expected_n."),

    /* Data source. OpenChainBench is a federation: every contributor
     * declares the Prometheus their harness publishes to. Schema-time
     * isPublicHttpsUrl + runtime DNS-resolve guard in the Prom client
     * defend the site from SSRF via a malicious or DNS-rebound URL. */
    prometheus: z
      .object({
        url: z
          .url()
          .refine(isPublicHttpsUrl, "Prometheus URL must be https:// and resolve to a public host (no loopback / RFC1918 / link-local / metadata IPs)")
          .optional(),
        window: window.optional(),
        /**
         * Cadence-aware freshness threshold for the cron health-check
         * alerter. A provider is treated as offline when no samples landed
         * in the last `expected_freshness_seconds`. Default 600 (10 min)
         * fits the high-frequency 10-30 s scrapers. Long-cadence benches
         * (5 min, 30 min, 1 h, 6 h) need to declare their own value here
         * - otherwise the cron sees them as offline most of the time and
         * spams slack on every probe gap.
         *
         * Rule of thumb: set this to roughly 2-3 x the scrape interval
         * so one missed cycle is tolerated, two missed cycles fire.
         */
        expected_freshness_seconds: z.number().int().positive().optional(),
        /**
         * Raw harness metric to probe for data freshness (lastRunAt).
         * REQUIRED in practice for benches whose queries read ocb:*
         * recorded series: recording rules keep emitting from their 24h
         * window long after a harness dies, so probing the recorded
         * series would mask the outage.
         */
        freshness_metric: z
          .string()
          .regex(/^[a-zA-Z_:][a-zA-Z0-9_:]*$/, "Must be a bare metric name")
          .optional(),
        /** For benches whose raw metrics are pulses (present a minute
         *  after each execution, then deleted): a persistent gauge whose
         *  VALUE is the unix time of the last run. Age = time() - max(it).
         *  Takes precedence over freshness_metric. */
        freshness_timestamp_metric: z
          .string()
          .regex(/^[a-zA-Z_:][a-zA-Z0-9_:]*$/, "Must be a bare metric name")
          .optional(),
        /** Bench-level sanity check for the per-provider `live_activity`
         *  probe: an instant query that must be > 0 for the "Feed down"
         *  UI to trust its per-provider verdicts. Meant to answer "are
         *  ANY of our probes still emitting". Zero means our end
         *  (harness / Prom scrape) is broken, not the provider — so the
         *  UI suppresses all per-provider down badges to avoid falsely
         *  blaming every source at once. When omitted, per-provider
         *  activity is trusted unconditionally. */
        probe_ok: promql.optional(),
      })
      .optional(),

    /* Optional drill-down dimensions. When set, the bench page renders
     * a tab selector for the dimension; queries get the corresponding
     * label filter injected server-side. Supported: chain, region.
     *
     * Values are constrained to a safe label-value alphabet because they
     * end up in PromQL selectors. escapePromLabelValue handles the wire
     * escape, but the regex below is defense-in-depth so a `value: "x\""`
     * never reaches the runtime in the first place. */
    dimensions: z
      .object({
        chain: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/), // PromQL label value
              label: z.string().min(1).max(64), // display label
            })
          )
          .optional(),
        region: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
              label: z.string().min(1).max(64),
            })
          )
          .optional(),
        kind: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
              label: z.string().min(1).max(64),
            })
          )
          .optional(),
        venue: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
              label: z.string().min(1).max(64),
            })
          )
          .optional(),
        /* Trade-size bucket (terminal-fill-quality: all / under25 /
         * 25to250 / over250). Same mechanics as `venue`: a plain label
         * injected into the selector, `all` meaning the pooled row. */
        bucket: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
              label: z.string().min(1).max(64),
            })
          )
          .optional(),
        amount_usd: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
              label: z.string().min(1).max(64),
            })
          )
          .optional(),
        /* Access tier. Unlike the other dimensions it injects no PromQL
         * label: it partitions the provider list by `provider.tier`, so
         * each cohort keeps its own queries (the keyed harness pins
         * tier="keyed" itself, the public one carries no tier label).
         * The first value is the headline cohort (canonical URL, title,
         * citation); the others are reachable through ?tier=<value>.
         * No `all` value: the cohorts are measured on different
         * endpoints and cadences and are never ranked together. */
        tier: z
          .array(
            z.object({
              value: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
              label: z.string().min(1).max(64),
              /** false = a published-but-never-ranked cohort (bench 282's
               *  free public endpoints): its rows show their figures and
               *  take no rank, no win and no badge anywhere. */
              ranked: z.boolean().optional(),
            })
          )
          .min(2)
          .refine((vals) => vals.every((v) => v.value !== "all"), "dimensions.tier: no `all` value, cohorts are never pooled")
          .optional(),
      })
      .optional(),

    /**
     * Per-bench axis labels for the dimension selectors. The UI's defaults
     * are named after the dimension KEY ("Venue", "Trade size", "Kind"),
     * which reads as noise on a bench that reuses a key for something
     * else: rpc-cost carries plan tiers in `venue` and monthly request
     * volume in `bucket`, so the stock labels actively mislead. Keys are
     * dimension keys; anything absent keeps the current label.
     */
    dimension_labels: z
      .object({
        chain: z.string().min(1).max(40).optional(),
        region: z.string().min(1).max(40).optional(),
        kind: z.string().min(1).max(40).optional(),
        venue: z.string().min(1).max(40).optional(),
        bucket: z.string().min(1).max(40).optional(),
        tier: z.string().min(1).max(40).optional(),
      })
      .strict()
      .optional(),

    /**
     * Default dimension scope for the unfiltered ("aggregate") build.
     * When set, the tier-A snapshot (sig "") is built with these labels
     * injected into every query selector, so the bench's headline view,
     * TL;DR, JSON-LD and OG all cite the scoped slice instead of an
     * average across dimensions. A reader-applied filter (region tab,
     * ?region= variant) always wins over these defaults. Keys must be
     * dimension keys (region/chain/kind/venue); values follow the same
     * PromQL label-value alphabet as dimension values.
     * First use: keyed-rpc-robinhood pins region=sgp so the default view
     * is the Singapore probe while the US-East tab stays available. */
    /**
     * How the headline value is scoped on a bench that declares
     * `dimensions.chain`.
     *
     * Default (absent) keeps the cross-chain aggregate the Prom queries
     * return. `contested_chains` narrows it to the chains where at least
     * two providers reported data, and drops a provider that has none of
     * those from the ranked field.
     *
     * The reason is that a cross-chain aggregate is a mix rather than a
     * comparison: it rewards a provider for the chains it happens to be
     * measured on. On wallet-labels-coverage that put StellarExpert and
     * XRPScan first and second, each scored on a single chain no other
     * provider reported, above a provider that led four contested ones.
     *
     * Opt-in per bench, and it describes a property rather than naming a
     * bench: any bench whose chain set contains uncontested chains is a
     * candidate. Excluded providers stay visible on their own chain tab.
     *
     * `full_coverage` answers a different bias with the same shape.
     * contested_chains asks whether a chain was contested; it does not ask
     * whether the providers being compared cover the same ground. On bench
     * 033 Route quotes Robinhood Chain alone, where it is genuinely fast,
     * and its all-chains figure was the mean of three Robinhood cells
     * (215 ms) against KyberSwap's mean of fifteen cells over five chains
     * (225 ms). That published Route as the fastest EVM swap quote API
     * overall, on a field it does not enter. Robinhood is contested, so
     * contested_chains leaves it untouched.
     *
     * Under `full_coverage` a provider missing from any chain that has
     * data is carried as unranked with a label naming what it covers,
     * instead of being ranked against providers that answer everywhere.
     * It keeps its own chain tab, where the comparison is like for like.
     */
    score_scope: z.enum(["contested_chains", "full_coverage"]).optional(),

    aggregate_filters: z
      .object({
        chain: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
        region: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
        kind: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
        venue: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
        tier: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
        /* A size pin, for a bench whose bucket dimension is a trade size
         * with no pooled `all` row (benches 320 and 321: $25 to $10,000).
         * Without it the unfiltered view would pool four sizes into one
         * median, which is no size anyone trades. */
        bucket: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/).optional(),
      })
      .strict()
      .optional(),

    /**
     * Optional per-provider chip labels rendered next to the provider
     * name in the ranking row. Keys are provider slugs, values are the
     * short chip text (max ~20 chars so it fits inline without wrapping).
     * Used for scan-time context on comparisons that would otherwise read
     * as apples-to-oranges (e.g. validator-yield: Solana includes MEV,
     * Ethereum excludes it, Hyperliquid has no MEV layer). Only providers
     * with a note render a chip; benches without provider_notes render
     * unchanged.
     */
    provider_notes: z
      .record(slug, z.string().min(1).max(30).refine(noAiDashes, noAiDashesMsg))
      .optional(),

    provider_footnotes: z
      .record(slug, z.string().min(1).max(400).refine(noAiDashes, noAiDashesMsg))
      .optional(),

    data_credit: z
      .string()
      .min(1)
      .max(300)
      .refine(noAiDashes, noAiDashesMsg)
      .optional(),

    /* Optional single PromQL returning one instant sample per
     * (provider[, chain][, region]) — e.g.
     *   avg by (provider, chain, region) (quantile_over_time(0.50, m[24h]))
     * Powers exact per-cell rankings (badge scoping, leadership claims)
     * in ONE Prom roundtrip instead of a chains × regions query fan-out.
     * Label values must match provider slugs / dimension values. */
    rank_matrix_query: z
      .string()
      .min(1)
      .max(2000)
      .refine(
        (q) => q.includes("provider"),
        "rank_matrix_query must group by the provider label"
      )
      .optional(),

    providers: z.array(provider).min(1),

    /**
     * Optional companion metrics rendered as switchable mini leaderboards
     * below the main table. Each panel declares a single Prometheus metric
     * name; the spec loader queries it per provider as
     * `<metric>{builder="<slug>"}` and stores the value. Used by the HL
     * frontends bench to surface execution quality, outage signal, taker
     * share, etc. without changing the main p50 headline.
     */
    /* Label for the headline tab of the metric panel switcher. Defaults
     * to `metric`; set it when the panels are size/window variants and
     * the headline needs its variant spelled out (e.g. "All-in at $1k"). */
    panel_main_label: z.string().min(1).max(80).optional(),
    /* One-line definition of the headline metric, shown as the tooltip
     * of the headline tab (panels carry their own `description`). */
    panel_main_description: z.string().min(1).max(300).optional(),
    /** When true, renders a stacked bar chart (absolute + % share) below
     *  the main chart on the bench page. Intended for volume-share benches
     *  where the relative contribution of each venue over time is the
     *  primary signal. */
    stacked_share: z.boolean().optional(),
    /**
     * Chart cadence for benches whose gauges move once a day (closed
     * UTC-day series such as perp-daily-volume). Sub-day ranges (1h, 6h,
     * 24h) would render a single point at "now", so `min_range` hides
     * them and `default_range` opens the chart on a window that holds
     * data. `window_label` replaces the "24h" suffix on the ledger's
     * headline columns ("last closed day").
     */
    chart: z
      .object({
        min_range: z.enum(["24h", "7d", "30d"]).optional(),
        default_range: z.enum(["24h", "7d", "30d", "90d", "1y"]).optional(),
        window_label: z.string().min(1).max(24).optional(),
        /** Metric panel to open on by chain (dimension value -> panel id).
         *  aggregator-head-lag opens Solana on "first_share": the headline
         *  there is the lag behind the first feed, so the leader reads 0 and
         *  the share of trades each feed reported first is the view that
         *  answers the question. Ignored when the URL carries ?view=. */
        default_panel_by_chain: z
          .record(
            z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
            z.string().regex(/^[a-z][a-z0-9_]*$/),
          )
          .optional(),
        /** Chains whose headline view is removed from the view switcher
         *  (the chain must have a default_panel_by_chain entry). Solana on
         *  aggregator-head-lag: the headline is a relative lag whose leader
         *  reads 1 ms by construction, so only the panels are offered. */
        hide_headline_by_chain: z
          .array(z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/))
          .optional(),
      })
      .strict()
      .optional(),
    metric_panels: z
      .array(
        z.object({
          id: z
            .string()
            .min(1)
            .max(40)
            .regex(/^[a-z][a-z0-9_]*$/, "Panel id must be lowercase snake_case"),
          label: z.string().min(1).max(80),
          description: z.string().max(300).optional(),
          /** The loader injects `<label_key>="<slug>"` into the metric's FIRST
           *  brace, and appends `{...}` when the metric has none. So a metric
           *  with no brace must be a bare metric or recording-rule name:
           *  anything else gets the selector pasted after a closing paren,
           *  which Prometheus answers 400 to.
           *
           *  Bench 313's `coverage` panel was the case, on the day it
           *  shipped. `100 * sum by (provider) (...) / (... > 0)` became
           *  `... > 0){provider="kyberswap-same-block"}`, four queries per
           *  provider all 400, and the panel published an empty values map
           *  while the bench's other four panels filled normally. Nothing on
           *  the page said a column was missing; the only trace was a line in
           *  the worker's log. The same injection is what
           *  applyDimensionsToSpec does with the selected dimensions, so this
           *  holds for every view, not only the default one. */
          metric: z
            .string()
            .min(1)
            .max(400)
            .refine(
              (m) => m.includes("{") || /^[A-Za-z_:][A-Za-z0-9_:]*$/.test(m.trim()),
              "A panel metric without a brace must be a bare metric name: the " +
                "loader appends the provider selector at the end, and Prometheus " +
                "rejects a selector pasted onto an expression. Put a `{...}` on " +
                "the selector the slug belongs to.",
            ),
          series: z.string().min(1).max(400).includes("{").optional(),
          /** The PromQL label that holds each provider's slug. Defaults to
           *  "builder"; other benches may use "provider", "venue", etc. */
          label_key: z.string().min(1).max(40).default("builder"),
          unit: z.enum(["ms", "s", "sec", "pct", "bps", "bp", "count", "slots", "usd", "gwei", "x", "sol"]),
          higher_is_better: z.boolean().default(false),
          /** When false the panel is data-only: it is loaded and can feed
           *  ledger_columns window variants, but renders no chart tab.
           *  Used for 7d/30d gauges that power the ledger's timeframe
           *  toggle without duplicating the headline metric as tabs. */
          tab: z.boolean().default(true),
          /** Dimension keys this panel's metric does NOT carry.
           *
           *  applyDimensionsToSpec appends every selected dimension to every
           *  panel metric, which is right when the metric is dimensioned and
           *  fatal when it is not: an appended `bucket="100m"` on a metric
           *  with no bucket label matches nothing, and the panel renders
           *  empty with no error anywhere.
           *
           *  Bench 282 is the case. `rpc_cost_units_per_request` is labelled
           *  (provider, kind, chain) and `rpc_cost_breakeven_requests` is
           *  labelled (provider, plan, chain); both pages append bucket and
           *  venue, so the first filled 4 of 75 views and the second showed
           *  1 provider of 9 — while the methodology promised units per
           *  request is published "so the arithmetic is checkable".
           *
           *  Listing a key here is a claim about the metric's label set, not
           *  a display preference: say what the harness actually emits. */
          ignore_dimensions: z.array(z.string().min(1).max(40)).max(8).optional(),
          /** False when a missing value is a STATEMENT rather than a gap, so
           *  the worker must not carry the previous one forward.
           *
           *  The carry exists for a query that failed. A query that filters
           *  deliberately looks identical to it from the merge's side, and
           *  the result is a value the panel refused being republished for
           *  the length of the carry ceiling. Measured on bench 311: the
           *  eth_call work term drops a non-positive difference because the
           *  heavy leg cannot be the faster one, and the carry put minus
           *  1.84 ms back on the board, where a lower-is-better view ranks
           *  it first. */
          carry: z.boolean().optional(),
          /** True when the panel measures a per-chain quantity, so the
           *  all-chains view must not publish a pooled version of it.
           *
           *  Pooling a latency across chains averages different block
           *  times, state sizes and node fleets into one number. Bench 311's
           *  methodology already says this of its window columns ("providers
           *  are comparable within a chain tab, across chains they are
           *  not"), and the three measured views were publishing exactly
           *  that pooled figure. Measured 2026-10-31, per-chain spread
           *  INSIDE one provider on the eth_call work term: getblock 1.94 ms
           *  on ethereum against 468.56 on hyperliquid, a factor of 242;
           *  quicknode a factor of 98; blockmachine 70. A chain-count floor
           *  does not help, because all three are measured on all 8 chains.
           *  The panel is omitted from the unfiltered view rather than
           *  blanked, so no tab opens onto nothing. */
          per_chain_only: z.boolean().optional(),
          /** Tiers this panel belongs to. Omitted means every tier.
           *
           *  API capability is probed on the keyed cohort only, so on a
           *  chain page's public tab these panels have nothing to say. A
           *  panel listed here is dropped on any other tier, and the
           *  ledger column that points at it is dropped with it, rather
           *  than drawing a column of dashes under a header that promises
           *  a reading. */
          tiers: z.array(z.string().min(1).max(40)).max(6).optional(),
          fees: z.enum(FEES_VIEWS).optional(),
        })
      )
      // Cap covers visible tabs plus data-only window panels (revenue,
      // volume and users each carry a 7d + 30d variant on the HL bench) and
      // the data-only annotations a bench needs to show a figure's arithmetic
      // rather than assert it. Bench 208 is the case that sets this bound: the
      // forfeited share of a liquidated position's margin only means anything
      // beside the loss at trigger, the share returned, the count behind the
      // median, the part of it that is fees rather than the venue's penalty,
      // and the leverage-neutral rate that answers the same question in money
      // instead of notional. Six panels that are one measurement.
      .max(17)
      .optional(),

    fees_removed: z
      .object({
        metric: z.string().min(1).max(80),
        panel_main_label: z.string().min(1).max(80),
        formula: z.string().min(1).max(400),
        metric_rename: z
          .record(promMetricName, promMetricName)
          .refine((r) => Object.keys(r).length > 0, "metric_rename is empty"),
      })
      .strict()
      .optional(),

    /**
     * Whether 0 is a real value on this bench rather than a missing one.
     *
     * The ledger and the summary strip prune all-zero rows, because on a
     * latency bench a provider emitting 0 ms is dead, not instant. On a
     * cost bench $0 is the answer: several RPC providers genuinely serve a
     * ten-million-request month for nothing, and pruning them made the
     * page name a paid provider as the cheapest option.
     *
     * Defaults false, so every existing bench keeps the behaviour it has.
     */
    zero_is_a_value: z.boolean().default(false),
    /**
     * Headline measured as the lag behind the first provider to deliver
     * (a per-block or per-trade race). The winner reads 0 by construction,
     * so a headline under `floor` is not a latency: it renders as "first",
     * with the provider's share of wins from the `share_panel` metric panel.
     * Without it the WebSocket boards printed a leader at 0.3 ms, an
     * interpolation inside the histogram's first bucket.
     */
    race_leader: z
      .object({ floor: z.number().positive(), share_panel: z.string() })
      .optional(),
    /** false when the providers' `success` query is a publication gate
     *  (0 or 1) rather than a probe success rate: the ledger then hides
     *  the Success and Reliability columns and describes an unpublished
     *  row as under its threshold, not as a dead endpoint. */
    ledger_reliability: z.boolean().default(true),
    priced_from_list: z.boolean().optional(),
    /**
     * Optional relabeling of the ledger's aggregate columns. For benches
     * whose unit has no percentile semantics (USD revenue leaderboards),
     * the p50/p90/p99/mean slots are repurposed; declaring ledger_columns
     * renders each column with an honest label and unit instead of the
     * default latency headers. `slot` reads the provider's headline slot,
     * `panel` reads the values of a metric_panels entry by id. The first
     * column is the headline (sort key, data bar, mobile column).
     */
    ledger_columns: z
      .array(
        z
          .object({
            label: z.string().min(1).max(28),
            slot: z.enum(["p50", "p90", "p99", "mean"]).optional(),
            panel: z.string().min(1).max(40).optional(),
            unit: z
              .enum(["ms", "s", "sec", "pct", "bps", "count", "slots", "usd", "gwei"])
              .optional(),
            /** Per-window value sources for the ledger's timeframe toggle.
             *  Maps a window key to a metric_panels id whose values hold
             *  this column's figure over that window. Columns without a
             *  mapping keep their 24h value (and are labeled as such)
             *  when a longer window is selected. The toggle renders only
             *  when at least one column declares windows. */
            windows: z
              .record(z.enum(["7d", "30d"]), z.string().min(1).max(40))
              .optional(),
          })
          .refine((c) => (c.slot != null) !== (c.panel != null), {
            message: "ledger column must set exactly one of slot or panel",
          }),
      )
      .min(1)
      // Nine covers a cost sheet (bench 268: value lost, trade size,
      // dollars lost, five cost components, fail rate); the ledger
      // scrolls sideways past that width.
      // Twelve, not nine, since 2026-11-02. A latency page that adds an API
      // capability matrix has to RE-DECLARE its p50/p90/p99 first, because
      // declaring any column switches the table out of its default layout,
      // so three of the slots are spent before the matrix starts. The cap
      // protects phone readability and the table already scrolls
      // horizontally in its own container; the capability columns are also
      // tier-gated, so the default public view still renders three.
      // Fourteen, not twelve, since 2026-11-04. The reviewer asked for the
      // heavy and archive methods as latency rather than as a yes/no
      // verdict, which adds two columns. The cap counts every DECLARED
      // column while readability depends on what one view RENDERS, and
      // these are tier-gated: public renders 3, keyed 11, keyed-heavy 6.
      .max(14)
      .optional(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    // A region-dimensioned bench without exact cell rankings would fall
    // back to cross-region-average badge logic, which is precisely the
    // bias the matrix exists to fix (a provider winning from one region
    // reads as the global leader). Refuse the spec instead.
    const realRegions = (spec.dimensions?.region ?? []).filter(
      (r) => r.value !== "all",
    );
    if (realRegions.length > 0 && !spec.rank_matrix_query) {
      ctx.addIssue({
        code: "custom",
        path: ["rank_matrix_query"],
        message:
          "Benches declaring dimensions.region must provide rank_matrix_query so badge claims are scoped per region",
      });
    }

    // Tier cohorts: every provider tier must be declared, every declared
    // tier must have at least one provider (an empty tab is a broken
    // selector), and the aggregate pin, when set, must be a declared
    // value. A provider `tier` on a bench without the dimension is a
    // typo that would silently do nothing.
    const tiers = spec.dimensions?.tier ?? [];
    const tierValues = new Set(tiers.map((t) => t.value));
    if (tiers.length === 0) {
      spec.providers.forEach((p, i) => {
        if (p.tier) {
          ctx.addIssue({
            code: "custom",
            path: ["providers", i, "tier"],
            message: "provider.tier requires dimensions.tier on the bench",
          });
        }
      });
    } else {
      const defaultTier = tiers[0].value;
      const seen = new Set<string>();
      spec.providers.forEach((p, i) => {
        const t = p.tier ?? defaultTier;
        seen.add(t);
        if (!tierValues.has(t)) {
          ctx.addIssue({
            code: "custom",
            path: ["providers", i, "tier"],
            message: `Unknown tier "${t}" (declared: ${[...tierValues].join(", ")})`,
          });
        }
      });
      for (const t of tierValues) {
        if (!seen.has(t)) {
          ctx.addIssue({
            code: "custom",
            path: ["dimensions", "tier"],
            message: `Tier "${t}" has no provider`,
          });
        }
      }
      const pinned = spec.aggregate_filters?.tier;
      if (pinned && !tierValues.has(pinned)) {
        ctx.addIssue({
          code: "custom",
          path: ["aggregate_filters", "tier"],
          message: `aggregate_filters.tier "${pinned}" is not a declared tier`,
        });
      }
    }

    const untyped = spec.providers.findIndex((p) => !p.venue_type);
    if (untyped >= 0 && spec.providers.some((p) => p.venue_type)) {
      ctx.addIssue({
        code: "custom",
        path: ["providers", untyped, "venue_type"],
        message: "venue_type is set on every provider of the bench or none",
      });
    }

    (spec.metric_panels ?? []).forEach((panel, i) => {
      if (panel.fees && !spec.fees_removed) {
        ctx.addIssue({
          code: "custom",
          path: ["metric_panels", i, "fees"],
          message: "metric_panels[].fees requires fees_removed on the bench",
        });
      }
    });
    for (const from of Object.keys(spec.fees_removed?.metric_rename ?? {})) {
      const read = spec.providers.some((p) =>
        metricNameRe(from).test(p.queries?.p50 ?? ""),
      );
      if (!read) {
        ctx.addIssue({
          code: "custom",
          path: ["fees_removed", "metric_rename", from],
          message: `No provider p50 query reads "${from}"`,
        });
      }
    }

    // A ledger column referencing a panel id that doesn't exist would
    // silently render "-" for every provider. Refuse at validate time.
    const panelIds = new Set((spec.metric_panels ?? []).map((p) => p.id));
    for (const [i, col] of (spec.ledger_columns ?? []).entries()) {
      if (col.panel && !panelIds.has(col.panel)) {
        ctx.addIssue({
          code: "custom",
          path: ["ledger_columns", i, "panel"],
          message: `Unknown metric_panels id "${col.panel}"`,
        });
      }
      for (const [w, panelId] of Object.entries(col.windows ?? {})) {
        if (!panelIds.has(panelId)) {
          ctx.addIssue({
            code: "custom",
            path: ["ledger_columns", i, "windows", w],
            message: `Unknown metric_panels id "${panelId}"`,
          });
        }
      }
    }
    // The ledger sorts, bars and badges off p50. The first displayed
    // column must be that same number or the table reads as mis-sorted.
    const firstCol = spec.ledger_columns?.[0];
    if (firstCol && firstCol.slot !== "p50") {
      ctx.addIssue({
        code: "custom",
        path: ["ledger_columns", 0, "slot"],
        message:
          "First ledger column must be slot p50 (the headline the table sorts by)",
      });
    }
  });

export type Spec = z.infer<typeof SpecSchema>;
export type SpecProvider = z.infer<typeof provider>;

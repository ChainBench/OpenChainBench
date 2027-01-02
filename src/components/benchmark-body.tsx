"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Benchmark } from "@/types/benchmark";
import { liveResults } from "@/lib/provider-filters";
import { matchesChainSlug } from "@/lib/chain-aliases";
import { ChainTabs } from "@/components/chain-tabs";
import { LedgerTable } from "@/components/ledger-table";
import { ProviderFootnotes } from "@/components/provider-footnotes";
import { LinkifiedText } from "@/components/linkified-text";
import { HlArchiveLeaderboard } from "@/components/hl-archive-leaderboard";
import { TimeSeriesChart } from "@/components/time-series-chart";
import type { Range as ChartRange } from "@/components/time-series-chart/scales";
import { LONG_RANGES } from "@/components/time-series-chart/scales";
import type {
  HlArchiveHistoryResponse,
  HlArchiveLongWindow,
} from "@/types/hl-archive";
import { RankedBarChart } from "@/components/ranked-bar-chart";
import { DistributionChart } from "@/components/distribution-chart";
import { DonutChart } from "@/components/donut-chart";
import { RegionGrid } from "@/components/region-grid";
import { MetricViewTabs } from "@/components/metric-view-tabs";
import type { ProviderLayer } from "@/types/benchmark";
import {
  VENUE_TYPE_PARAM,
  filterByVenueType,
  scopeToVenueType,
} from "@/lib/venue-type-filter";
import { useVenueTypeView } from "@/hooks/use-venue-type-view";
import type { FeesView } from "@/lib/spec-schema";
import { CountLeaderboard } from "@/components/count-leaderboard";
import { shownVariant } from "@/lib/shown-variant";
import { SummaryStat } from "@/components/summary-stat";
import { ViewSwitcher } from "@/components/view-switcher";
import { fmtAsOfUtc, fmtHeadline, fmtUnit } from "@/lib/format";
import { computeFieldStats, rankedRows } from "@/lib/stats";
import { nounFor } from "@/lib/row-noun";
import { rankedCandidates } from "@/lib/citation";
import { defaultViewFor, viewsForBenchmark } from "@/lib/views";
import { isSelectablePanelView, resolvePanelView } from "@/lib/panel-view";
import { useViewPreference } from "@/hooks/use-view-preference";
import type { ChainMeta } from "@/components/chain-tabs";
import { FileText, Check } from "lucide-react";
import { Hint } from "@/components/hint";
import { StackedShareChart } from "@/components/stacked-share-chart";
import { tierInHash } from "@/lib/tier-hash";

type ChainOption = { value: string; label: string };

/** One labelled row of dimension tabs (Chain, Region, …). Reuses the
 *  existing ChainTabs visual so we keep one design vocabulary for filters. */
function DimensionRow({
  label,
  options,
  selected,
  onSelect,
  metaByValue,
}: {
  label: string;
  options: ChainOption[];
  selected: string | null;
  onSelect: (v: string) => void;
  metaByValue?: Record<string, ChainMeta>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="font-sans text-[10px] uppercase tracking-[0.18em] text-ink-faint shrink-0 w-14 font-medium">
        {label}
      </span>
      <ChainTabs
        options={options}
        selected={selected}
        onSelect={onSelect}
        meta={metaByValue}
      />
    </div>
  );
}

/** Mutate `url.searchParams` to keep one dimension param in sync.
 *  Removes the param when the value is the first option (the implicit
 *  default) so canonical URLs stay short. */
function syncParam(
  url: URL,
  key: string,
  value: string | null,
  options: ChainOption[],
) {
  const fallback = options[0]?.value ?? null;
  if (!options.length || !value || value === fallback) {
    url.searchParams.delete(key);
  } else {
    url.searchParams.set(key, value);
  }
}

function summarize(b: Benchmark | undefined): ChainMeta | null {
  if (!b) return null;
  const live = liveResults(b.results);
  if (live.length === 0) return { providers: 0, metric: b.metric };
  const sorted = [...rankedRows(live)].sort((a, c) =>
    b.higherIsBetter ? c.ms.p50 - a.ms.p50 : a.ms.p50 - c.ms.p50
  );
  return {
    providers: live.length,
    metric: b.metric,
    leader: {
      name: sorted[0].name,
      value: fmtUnit(sorted[0].ms.p50, b.unit),
    },
  };
}

/**
 * Client wrapper that renders the dynamic body of a bench detail page.
 *
 * Receives the AGGREGATE view server-side. Filtered variants are fetched
 * on demand from /variant, because embedding every one of them made ISR
 * regenerations take 30 to 60 s; see the longer note at the variantMap
 * state below, which is the authority on this. While a variant loads the
 * aggregate keeps rendering, so a tab flip never blanks the page.
 *
 * This used to read "receives every chain variant pre-fetched
 * server-side, no network round-trip", which was true before that change
 * and then described the opposite of what the file does 350 lines down.
 * It cost two of us a wrong diagnosis on 2026-10-29: a chain tab showing
 * last cycle's board was explained as the page having baked stale numbers
 * in, and the generalisation drawn from that ("a tab is a snapshot and
 * nothing can force it") was published to a third party before anyone
 * read the code under the comment. The tab is a live fetch; what was
 * actually stale was the measuring browser's own disk cache, because
 * /variant sends `cache-control: public` with no max-age and a client may
 * then apply heuristic freshness.
 *
 * A comment that describes the previous design is worse than no comment:
 * it reads as understanding, so nobody checks it.
 *
 * URL is kept in sync via `history.replaceState` so the active tab is
 * shareable, but we never trigger Next.js navigation (which would defeat
 * the whole point).
 */
/** Stable variant-map key mirroring `page.tsx:variantKey`. */
function variantKey(
  chain: string | null,
  region: string | null,
  kind: string | null,
  venue: string | null = null,
  tier: string | null = null,
  bucket: string | null = null,
  fees: FeesView | null = null,
): string {
  return `${chain ?? "__none"}|${region ?? "__none"}|${kind ?? "__none"}|${venue ?? "__none"}|${tier ?? "__none"}|${bucket ?? "__none"}|${fees ?? "__none"}`;
}

const UNPUBLISHED_RETRY_MS = 60_000;
/** A variant request that failed (5xx, timeout, network) is retried this
 *  many times, this far apart, before the tab gives up and keeps the
 *  aggregate. A cold first render can exceed the function's budget. */
const FAILED_RETRIES = 3;
const FAILED_RETRY_MS = 5_000;

const FEES_OPTIONS: ChainOption[] = [
  { value: "included", label: "Included" },
  { value: "removed", label: "Removed" },
];

/** Region values that appear in extras.seriesByRegion24h. Used when the
 *  spec doesn't declare `dimensions.region` but the chart still has
 *  per-region series - so we can offer the same picker affordance at the
 *  top of the page next to Chain rather than buried in the chart toolbar. */
function chartOnlyRegions(b: Benchmark): string[] {
  const byRegion = b.extras.seriesByRegion24h ?? {};
  const set = new Set<string>();
  for (const slug of Object.keys(byRegion)) {
    for (const r of Object.keys(byRegion[slug])) set.add(r);
  }
  return Array.from(set).sort();
}

const REGION_DISPLAY: Record<string, string> = {
  "us-east": "US-East",
  "us-west": "US-West",
  "eu-west": "EU-West",
  "ap-southeast": "AP-Southeast",
  global: "Global",
};

const RANGE_CFG: Record<string, { nPoints: number; hours: number; label: string }> = {
  "1h": { nPoints: 3, hours: 1, label: "1 h" },
  "6h": { nPoints: 18, hours: 6, label: "6 h" },
  "24h": { nPoints: 72, hours: 24, label: "24 h" },
  "7d": { nPoints: 84, hours: 168, label: "7 d" },
  "30d": { nPoints: 60, hours: 720, label: "30 d" },
};

function CsvButton({ benchmark, range }: { benchmark: Benchmark; range: string }) {
  const [done, setDone] = useState(false);
  const cfg = RANGE_CFG[range] ?? RANGE_CFG["24h"];
  const series =
    (range === "7d" ? benchmark.extras.series7d : undefined) ??
    (range === "30d" ? benchmark.extras.series30d : undefined) ??
    benchmark.extras.series24h;

  const onClick = useCallback(() => {
    if (!series || Object.keys(series).length === 0) return;
    const slugs = benchmark.results.map((r) => r.slug);
    const stepMs = (cfg.hours * 3_600_000) / cfg.nPoints;
    const now = Date.now();
    const header = ["timestamp", ...slugs].join(",");
    const rows = Array.from({ length: cfg.nPoints }, (_, i) => {
      const ts = new Date(now - cfg.hours * 3_600_000 + (i + 1) * stepMs).toISOString();
      return [ts, ...slugs.map((s) => { const v = series[s]?.[i]; return v == null ? "" : String(v); })].join(",");
    });
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `openchainbench-${benchmark.slug}-${range}.csv`;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  }, [benchmark, series, cfg, range]);

  if (!series || Object.keys(series).length === 0) return null;
  return (
    <Hint label={`Download CSV (${cfg.label})`}>
      <button
        type="button"
        onClick={onClick}
        aria-label="Download CSV"
        className="inline-flex items-center justify-center rounded-md border border-ink/15 bg-paper p-1.5 text-ink shadow-sm transition-colors hover:bg-paper-soft"
      >
        {done ? <Check size={13} strokeWidth={2.4} /> : <FileText size={13} strokeWidth={2} />}
      </button>
    </Hint>
  );
}

export function BenchmarkBody({
  variants,
  chainOptions,
  regionOptions,
  kindOptions = [],
  venueOptions = [],
  bucketOptions = [],
  tierOptions = [],
  resolvableTiers,
  dimensionLabels,
  venuesForChain,
  initialChain,
  initialRegion,
  initialKind = null,
  initialVenue = null,
  initialBucket = null,
  initialTier = null,
  hasLongHistory = false,
  pageActions,
  headlineCohortBlock,
}: {
  variants: Record<string, Benchmark>;
  chainOptions: ChainOption[];
  regionOptions: ChainOption[];
  kindOptions?: ChainOption[];
  venueOptions?: ChainOption[];
  /** Trade-size buckets (terminal-fill-quality). Same shape as venue. */
  bucketOptions?: ChainOption[];
  /** Per-bench axis labels. The stock labels are named after the
   *  dimension KEY, which misleads on a bench that reuses a key for
   *  something else (rpc-cost carries plan tiers in `venue` and monthly
   *  request volume in `bucket`). Absent keys keep the stock label. */
  dimensionLabels?: {
    chain?: string;
    region?: string;
    kind?: string;
    venue?: string;
    bucket?: string;
    tier?: string;
  };
  /** Access tiers (public / keyed), headline cohort first. The first
   *  option is the aggregate itself: it never hits the variant API and
   *  never appears in the URL. Another tier rides in the URL fragment
   *  (`#tier=keyed`), not the query string: one document for crawlers,
   *  the Private tab for readers (product pages, the hub and the
   *  citations link that form; `?tier=keyed` is still accepted). */
  tierOptions?: ChainOption[];
  /** Every tier the spec declares, including the ones the Access row does
   *  not show. `tierOptions` answers "what does the row display"; this
   *  answers "what can a URL name", and they are not the same question.
   *  Conflating them made ?tier=keyed-cold and #tier=keyed-cold fall back
   *  to the public cohort in silence (checked in a browser 2026-11-03),
   *  even though the hash mechanism exists so a reader can link a tab.
   *  Defaults to tierOptions, so a caller that passes nothing is unchanged. */
  resolvableTiers?: ChainOption[];
  /** Per-chain venue availability map. When present, venue tabs are filtered
   *  to only show venues that have data for the currently selected chain. */
  venuesForChain?: Record<string, string[]>;
  initialChain: string | null;
  initialRegion: string | null;
  initialKind?: string | null;
  initialVenue?: string | null;
  initialBucket?: string | null;
  initialTier?: string | null;
  /** When true, render the long-window archive toggle (24h..All time)
   *  below the main ledger. Only set on benches whose harness ships a
   *  long-window archive blob (currently: hyperliquid-frontends). */
  hasLongHistory?: boolean;
  /** Page-level toolbar (Image / Video / Report). Rendered inline in the
   *  chart's header row on the left of the ViewSwitcher so the sharing
   *  affordances sit visually next to the per-chart Copy / Download
   *  button instead of floating alone at the top of the page. */
  pageActions?: import("react").ReactNode;
  /** Server-rendered block that belongs to the headline cohort only
   *  (the public endpoint URLs of a chain RPC page). Rendered under the
   *  ledger and hidden while another tier (Private) is selected: keyed
   *  URLs are never listed, so the block would contradict the table. */
  headlineCohortBlock?: import("react").ReactNode;
}) {
  // Read ?chain= / ?region= / ?kind= client-side. The server can't read these any
  // more (doing so would force /benchmarks/<slug> to render dynamic on
  // every visit) so URL-driven filter state is hydrated here. Falls back
  // to the server-rendered initial when the URL has no filter or a
  // value that doesn't match the spec's dimensions.
  const resolvable = resolvableTiers ?? tierOptions;
  const searchParams = useSearchParams();
  const urlChain = searchParams.get("chain");
  const urlRegion = searchParams.get("region");
  const urlKind = searchParams.get("kind");
  const urlVenue = searchParams.get("venue");
  const urlBucket = searchParams.get("bucket");
  const urlTier = searchParams.get("tier");
  const urlFees = searchParams.get("fees");
  const feesRemovable = Object.values(variants).some((v) => v.feesRemovable);
  const urlLayer = searchParams.get("layer");
  const urlVenueType = searchParams.get(VENUE_TYPE_PARAM);
  // Canonical-aware lookup: a URL with the new slug ("?chain=gram")
  // still selects the dimension whose YAML value is the legacy "ton".
  const resolvedInitialChain =
    (urlChain &&
      chainOptions.find((c) => matchesChainSlug(c.value, urlChain))?.value) ??
    initialChain;
  const resolvedInitialRegion =
    (urlRegion && regionOptions.find((r) => r.value === urlRegion)?.value) ?? initialRegion;
  const resolvedInitialKind =
    (urlKind && kindOptions.find((k) => k.value === urlKind)?.value) ?? initialKind;
  const resolvedInitialVenue =
    (urlVenue && venueOptions.find((v) => v.value === urlVenue)?.value) ?? initialVenue;
  const resolvedInitialBucket =
    (urlBucket && bucketOptions.find((b) => b.value === urlBucket)?.value) ?? initialBucket;
  const resolvedInitialTier =
    (urlTier && resolvable.find((t) => t.value === urlTier)?.value) ?? initialTier;
  const resolvedInitialLayer: ProviderLayer =
    urlLayer === "l2" ? "l2" : "l1";

  const [chain, setChain] = useState<string | null>(resolvedInitialChain);
  const [region, setRegion] = useState<string | null>(resolvedInitialRegion);
  const [kind, setKind] = useState<string | null>(resolvedInitialKind);
  const [venue, setVenue] = useState<string | null>(resolvedInitialVenue);
  const [bucket, setBucket] = useState<string | null>(resolvedInitialBucket);
  const [tier, setTier] = useState<string | null>(resolvedInitialTier);
  const [fees, setFees] = useState<FeesView>(
    feesRemovable && urlFees === "removed" ? "removed" : "included",
  );
  const [layer, setLayer] = useState<ProviderLayer>(resolvedInitialLayer);
  // `#tier=<t>` is invisible to the server and to useSearchParams: read
  // it once after mount.
  useEffect(() => {
    if (resolvable.length === 0) return;
    const apply = () => {
      const asked = tierInHash(window.location.hash);
      const fromHash = resolvable.find((t) => t.value === asked)?.value;
      if (fromHash) setTier(fromHash);
    };
    apply();
    // Same-page links (the TL;DR's "Private tab") change the hash
    // without a remount.
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Active companion-metric panel. null = main spec metric (default chart
  // data, default unit, default header). When a panel id is set, the
  // chart pulls its per-provider series from panel.seriesByProvider,
  // swaps the header label to panel.label, and the Y-axis unit to
  // panel.unit. Hydrated from ?view=<id> so the share-card / video
  // exporters (which read window.location) can reproduce the reader's
  // current view; the URL-sync useEffect below writes the reverse trip.
  // Validity is checked against the initial variant map; a stale ?view=
  // (e.g. panel dropped from the spec between deploys) falls back to
  // null instead of pinning an invalid id.
  // A panel declaring `tab: false` is data-only: the type says so, it renders
  // no chart tab, and it must not be reachable as a view either. It was: this
  // check only asked whether the id existed, so `?view=<data-only panel>`
  // switched the board to the panel view, where pickValue coerces a provider
  // with no reading to 0 (ledger-table.tsx:222). On the coverage bench that
  // published "this provider declines tracing" for a provider whose key we
  // were refused on and never asked, which is the one thing the harness is
  // built to refuse to invent. The columns handle absence correctly as a
  // dash, so the fault was invisible on the default board.
  //
  // The same type comment that declares `tab` also promises providers with no
  // data "render as no data instead of zero". Honouring the flag here is what
  // makes that true for every route into the view.
  const urlView = searchParams.get("view");
  const [activePanelId, setActivePanelId] = useState<string | null>(() =>
    fees === "removed"
      ? urlView
      : resolvePanelView(urlView, Object.values(variants)[0]?.metricPanels ?? []),
  );
  const handleFeesSelect = (value: string) => {
    const next: FeesView = value === "removed" ? "removed" : "included";
    if (next === fees) return;
    setFees(next);
    setActivePanelId(null);
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    syncParam(url, "chain", chain, chainOptions);
    syncParam(url, "region", region, regionOptions);
    syncParam(url, "kind", kind, kindOptions);
    syncParam(url, "venue", venue, venueOptions);
    syncParam(url, "bucket", bucket, bucketOptions);
    // Tier travels in the fragment (see tierOptions above); a legacy
    // ?tier= in the address bar is folded into it.
    url.searchParams.delete("tier");
    const tierFragment =
      tierOptions.length > 0 && tier && tier !== tierOptions[0].value ? `tier=${tier}` : "";
    // Leave a plain anchor (#public-endpoints, #methodology) alone.
    if (tierFragment || /tier=/.test(url.hash)) url.hash = tierFragment;
    if (fees === "removed") url.searchParams.set("fees", fees);
    else url.searchParams.delete("fees");
    // Layer param: drop when default ("l1"), keep when user picked l2.
    if (layer === "l1") url.searchParams.delete("layer");
    else url.searchParams.set("layer", layer);
    // View param: metric-panel selection. null = main spec metric =
    // no param (canonical URL stays clean when no view has been picked).
    if (activePanelId) url.searchParams.set("view", activePanelId);
    else url.searchParams.delete("view");
    const next = url.pathname + (url.search ? url.search : "") + (url.hash ? url.hash : "");
    if (next !== window.location.pathname + window.location.search + window.location.hash) {
      window.history.replaceState(null, "", next);
    }
  }, [chain, region, kind, venue, bucket, tier, fees, layer, activePanelId, chainOptions, regionOptions, kindOptions, venueOptions, bucketOptions, tierOptions]);

  const fallbackChain = chainOptions[0]?.value ?? null;
  const fallbackRegion = regionOptions[0]?.value ?? null;
  const fallbackKind = kindOptions[0]?.value ?? null;
  const fallbackVenue = venueOptions[0]?.value ?? null;
  const fallbackBucket = bucketOptions[0]?.value ?? null;
  // The headline tier is the aggregate: represented as null in the
  // variant key and absent from the variant query string.
  const headlineTier = tierOptions[0]?.value ?? null;
  const tierParam = (t: string | null): string | null =>
    t && t !== headlineTier ? t : null;
  const effectiveChain = chainOptions.length > 0 ? (chain ?? fallbackChain) : null;

  // Per-chain default view (spec chart.default_panel_by_chain). Applied
  // when the reader lands without ?view= and each time the chain tab
  // changes, so Solana on aggregator-head-lag opens on First to report
  // while Base keeps the head lag headline. A ?view= in the URL wins on
  // first paint; after that the chain tab drives it like a fresh visit.
  // The chart block is editorial and rides on whichever variant went
  // through overlayEditorial; a URL-seeded filtered variant may not carry
  // it, so look across every seeded variant rather than the first one.
  const chartConfig = Object.values(variants).find((v) => v.chart)?.chart;
  const defaultPanelByChain = chartConfig?.defaultPanelByChain;
  const hideHeadline = Boolean(
    effectiveChain && chartConfig?.hideHeadlineByChain?.includes(effectiveChain),
  );
  const urlViewPinned = useRef(Boolean(urlView));
  useEffect(() => {
    if (!defaultPanelByChain) return;
    if (urlViewPinned.current) {
      urlViewPinned.current = false;
      return;
    }
    const want = effectiveChain ? defaultPanelByChain[effectiveChain] ?? null : null;
    const seedPanels = Object.values(variants)[0]?.metricPanels ?? [];
    const valid = want && seedPanels.some((p) => p.id === want) ? want : null;
    setActivePanelId(valid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveChain]);
  const effectiveRegion = regionOptions.length > 0 ? (region ?? fallbackRegion) : null;
  const effectiveKind = kindOptions.length > 0 ? (kind ?? fallbackKind) : null;
  const effectiveVenue = venueOptions.length > 0 ? (venue ?? fallbackVenue) : null;
  const effectiveBucket = bucketOptions.length > 0 ? (bucket ?? fallbackBucket) : null;
  const effectiveTier = tierOptions.length > 0 ? tierParam(tier ?? headlineTier) : null;
  const effectiveFees: FeesView | null =
    feesRemovable && fees === "removed" ? "removed" : null;

  // Cross-dimension filtering: hide venue tabs with no data for the active
  // chain, and hide chain tabs with no data for the active venue.
  // Venue tabs are never filtered by chain: the user picks a launchpad first,
  // then drills into a chain. The reverse (chain → hides venues) is confusing
  // because launchpad tabs disappear unexpectedly.
  const filteredVenueOptions = venueOptions;

  const chainsForVenue = useMemo(() => {
    if (!venuesForChain) return undefined;
    const out: Record<string, string[]> = {};
    for (const [c, venues] of Object.entries(venuesForChain)) {
      for (const v of venues) (out[v] ??= []).push(c);
    }
    return out;
  }, [venuesForChain]);

  const filteredChainOptions = useMemo(() => {
    if (!chainsForVenue || !effectiveVenue || effectiveVenue === "all") return chainOptions;
    const valid = chainsForVenue[effectiveVenue];
    if (!valid || valid.length === 0) return chainOptions;
    const validSet = new Set(valid);
    // Strip the "all" aggregate option when a specific venue is selected: mixing
    // chains is unfair (a Solana-only provider scores 0% on Base tokens).
    return chainOptions.filter((c) => c.value !== "all" && validSet.has(c.value));
  }, [chainOptions, chainsForVenue, effectiveVenue]);

  // The page ships ONLY the aggregate view (embedding every variant made
  // ISR regenerations take 30-60 s). Filtered variants are fetched here
  // on demand; while one loads, the aggregate keeps rendering so the tab
  // flip never blanks the page. Failed fetches keep the aggregate (the
  // tab still works, numbers stay cross-dimension) and may retry on the
  // next flip.
  const [variantMap, setVariantMap] = useState<Record<string, Benchmark>>(variants);
  const [unpublishedKeys, setUnpublishedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [unpublishedRetry, setUnpublishedRetry] = useState(0);
  const failedTries = useRef<Record<string, number>>({});
  const activeKey = variantKey(effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket, effectiveFees);
  const includedKey = variantKey(effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket);
  const aggregateBench =
    variants[variantKey(null, null, null, null, null)] ?? Object.values(variants)[0];
  const isAllSelection =
    (!effectiveChain || effectiveChain === "all") &&
    (!effectiveRegion || effectiveRegion === "all") &&
    (!effectiveKind || effectiveKind === "all") &&
    (!effectiveVenue || effectiveVenue === "all") &&
    (!effectiveBucket || effectiveBucket === "all") &&
    !effectiveTier &&
    !effectiveFees;
  useEffect(() => {
    if (variantMap[activeKey] || !aggregateBench) return;
    // The all/all/all selection IS the aggregate: derived at render time,
    // nothing to fetch.
    if (isAllSelection) return;
    const isAll = (v: string | null) => !v || v === "all";
    const qs = new URLSearchParams();
    if (!isAll(effectiveChain)) qs.set("chain", effectiveChain!);
    if (!isAll(effectiveRegion)) qs.set("region", effectiveRegion!);
    if (!isAll(effectiveKind)) qs.set("kind", effectiveKind!);
    if (!isAll(effectiveVenue)) qs.set("venue", effectiveVenue!);
    // The bucket was missing from both the all-selection test and the
    // query string, so picking only a bucket fetched nothing and any
    // other fetch returned the default bucket's numbers, which then got
    // cached under a key that DOES include the bucket. Every bucket tab
    // rendered the default one's figures. Affects any bench with a
    // bucket dimension, bench 268's trade sizes included.
    if (!isAll(effectiveBucket)) qs.set("bucket", effectiveBucket!);
    if (effectiveTier) qs.set("tier", effectiveTier);
    let cancelled = false;
    if (effectiveFees && !variantMap[includedKey]) {
      fetch(`/api/bench/${aggregateBench.slug}/variant?${qs.toString()}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((v: Benchmark | null) => {
          if (!cancelled && v) {
            setVariantMap((m) => (m[includedKey] ? m : { ...m, [includedKey]: v }));
          }
        })
        .catch(() => {});
    }
    if (effectiveFees) qs.set("fees", effectiveFees);
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const retryFailed = () => {
      if (cancelled) return;
      const n = failedTries.current[activeKey] ?? 0;
      if (n >= FAILED_RETRIES) return;
      failedTries.current[activeKey] = n + 1;
      retryTimer = setTimeout(() => setUnpublishedRetry((k) => k + 1), FAILED_RETRY_MS);
    };
    fetch(`/api/bench/${aggregateBench.slug}/variant?${qs.toString()}`)
      .then((r) => {
        if (!cancelled && r.status >= 500) retryFailed();
        if (!cancelled && r.status === 404 && effectiveFees) {
          setUnpublishedKeys((s) => new Set(s).add(activeKey));
          retryTimer = setTimeout(
            () => setUnpublishedRetry((n) => n + 1),
            UNPUBLISHED_RETRY_MS,
          );
        }
        return r.ok ? r.json() : null;
      })
      .then((v: Benchmark | null) => {
        if (!cancelled && v) setVariantMap((m) => ({ ...m, [activeKey]: v }));
      })
      .catch(() => retryFailed());
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, unpublishedRetry]);

  // Background prefetch of the adjacent variants: every chain at the
  // current region/kind plus every region at the current chain. The
  // first fetch of a combo costs 1-7s server-side (function cold start
  // + first render), which the user otherwise eats as a long dimmed
  // state after clicking a tab. Warming them right after mount turns
  // tab flips into in-memory swaps. Staggered 400ms apart to stay
  // gentle; the variant API dedupes across users via its 300s cache,
  // and re-runs when the user settles on a new axis value so the
  // cross-axis re-warms.
  useEffect(() => {
    if (!aggregateBench) return;
    const isAll = (v: string | null) => !v || v === "all";
    type Combo = [string | null, string | null, string | null, string | null, string | null, string | null, FeesView | null];
    const otherFees: FeesView | null = effectiveFees ? null : "removed";
    const combos: Combo[] = [
      ...chainOptions.map((c) => [c.value, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket, effectiveFees] as Combo),
      ...regionOptions.map((r) => [effectiveChain, r.value, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket, effectiveFees] as Combo),
      ...venueOptions.map((v) => [effectiveChain, effectiveRegion, effectiveKind, v.value, effectiveTier, effectiveBucket, effectiveFees] as Combo),
      ...tierOptions.map((t) => [effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, tierParam(t.value), effectiveBucket, effectiveFees] as Combo),
      ...bucketOptions.map((b) => [effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, b.value, effectiveFees] as Combo),
      ...(feesRemovable
        ? [[effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket, otherFees] as Combo]
        : []),
    ];
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    let i = 0;
    for (const [c, r, k, vn, t, bk, fv] of combos) {
      if (isAll(c) && isAll(r) && isAll(k) && isAll(vn) && isAll(bk) && !t && !fv) continue;
      const key = variantKey(c, r, k, vn, t, bk, fv);
      if (variantMap[key]) continue;
      const qs = new URLSearchParams();
      if (!isAll(c)) qs.set("chain", c!);
      if (!isAll(r)) qs.set("region", r!);
      if (!isAll(k)) qs.set("kind", k!);
      if (!isAll(vn)) qs.set("venue", vn!);
      if (!isAll(bk)) qs.set("bucket", bk!);
      if (t) qs.set("tier", t);
      if (fv) qs.set("fees", fv);
      timers.push(
        setTimeout(() => {
          if (cancelled) return;
          fetch(`/api/bench/${aggregateBench.slug}/variant?${qs.toString()}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((v: Benchmark | null) => {
              if (!cancelled && v) {
                setVariantMap((m) => (m[key] ? m : { ...m, [key]: v }));
              }
            })
            .catch(() => {});
        }, 400 * i++),
      );
    }
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
    // variantMap intentionally omitted: presence is re-checked inside the
    // functional setState, a duplicate in-flight fetch is harmless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, effectiveFees, aggregateBench]);

  const {
    benchmark,
    shownFees,
    pending: variantPending,
    unpublished: feesUnpublished,
    placeholderNote,
  } = shownVariant({
    active: variantMap[activeKey],
    included: variantMap[includedKey],
    aggregate: aggregateBench,
    fees: effectiveFees,
    unpublished: unpublishedKeys.has(activeKey),
    isAllSelection,
  });
  if (
    activePanelId &&
    shownFees &&
    !resolvePanelView(activePanelId, benchmark.metricPanels ?? [])
  ) {
    setActivePanelId(null);
  }
  // Chain RPC pages put their endpoint list above the ledger, see below.
  const endpointsFirst = benchmark.category === "RPCs";

  // L1/L2 layer counts. When both > 0 the bench mixes L1 and L2 chains
  // and we render a top-level Layer toggle that filters the entire page
  // (chart + summary + ledger) to one layer at a time. Default is L1.
  const layerCounts = useMemo(() => {
    let l1 = 0;
    let l2 = 0;
    const results = benchmark?.results ?? [];
    for (const r of results) {
      if (r.layer === "l1") l1++;
      else if (r.layer === "l2") l2++;
    }
    return { all: results.length, l1, l2 };
  }, [benchmark]);
  const hasLayerSplit = layerCounts.l1 > 0 && layerCounts.l2 > 0;

  const venueTypeFilter = useVenueTypeView(benchmark, urlVenueType);
  const venueView = venueTypeFilter.view;
  const summarizeScoped = (b: Benchmark | undefined) =>
    summarize(scopeToVenueType(b, venueView));

  const viewBenchmark = useMemo(() => {
    if (!benchmark || (!hasLayerSplit && venueView === "all")) {
      return benchmark;
    }
    const byLayer = hasLayerSplit
      ? benchmark.results.filter((r) => r.layer === layer)
      : benchmark.results;
    return {
      ...benchmark,
      results: filterByVenueType(byLayer, venueView),
    };
  }, [benchmark, hasLayerSplit, layer, venueView]);
  const venueViewEmpty =
    venueView !== "all" &&
    !!viewBenchmark &&
    liveResults(viewBenchmark.results).length === 0;

  const asOfUtc = benchmark ? fmtAsOfUtc(benchmark.lastRunAt) : null;

  // View switcher state. Per-bench, persisted via localStorage. Default
  // mirrors the heuristic the page used before the switcher existed so
  // an anonymous user with no prior preference sees the same layout
  // they always saw.
  const allowedViews = viewBenchmark ? viewsForBenchmark(viewBenchmark) : [];
  const defaultView = viewBenchmark ? defaultViewFor(viewBenchmark) : "timeseries";
  const [view, setView, viewMounted] = useViewPreference(
    viewBenchmark?.slug ?? "",
    defaultView,
    allowedViews,
  );

  // Shared exclusion set across every chart view on this page. A reader
  // who hides a provider on the ranked-bar view sees the same provider
  // hidden when they switch to distribution or donut - the model is
  // "this is the field of providers the reader chose to focus on",
  // not "what each view chose to drop". Resets on bench navigation.
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const toggleExclude = (slug: string) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });
  const resetExcluded = () => setExcluded(new Set());

  // Region tabs derived from chart-only per-region series data when the spec
  // doesn't declare `dimensions.region`. Keeping the affordance at the top
  // alongside Chain so both filters live in one visual block instead of
  // being split between the dimension row and the chart toolbar.
  const chartRegions = useMemo(
    () => (benchmark ? chartOnlyRegions(benchmark) : []),
    [benchmark],
  );
  const showChartRegionRow = regionOptions.length === 0 && chartRegions.length > 1;
  const [chartRegion, setChartRegion] = useState<string>("all");

  // activePanelId is declared earlier (before the URL-sync effect) so
  // ?view=<id> stays in lockstep with chain / region / kind / venue in
  // replaceState. See the initializer above.
  // Single Top-N value shared across every chart view AND the ledger
  // so a reader who picks "Top 5" sees the same 5 providers in every
  // surface. Each chart still computes its own option set off its own
  // post-filter cohort, but the active value is parent-controlled.
  const [topN, setTopN] = useState<number | null>(null);
  const topNControl = useMemo(() => ({ topN, setTopN }), [topN]);
  const chartRegionOptions: ChainOption[] = useMemo(
    () => [
      { value: "all", label: "All" },
      ...chartRegions.map((r) => ({ value: r, label: REGION_DISPLAY[r] ?? r })),
    ],
    [chartRegions],
  );

  // Unified chart range. Default to the chart's own default ("24h") so
  // short ranges keep the existing visual exactly. When the bench has
  // long-window archive history, this state is also passed to the
  // leaderboard below so chart pills + ledger source stay in sync.
  // A daily-cadence bench (spec `chart.default_range`) opens on its own
  // window instead; the chart hides the sub-day pills in that case.
  const [chartRange, setChartRange] = useState<ChartRange>(
    (benchmark.chart?.defaultRange as ChartRange | undefined) ?? "24h",
  );

  // Per-window cache of the long-window archive payload. Populated lazily
  // when the user clicks a 90d/180d/1y/all pill, and used both to feed
  // the chart's `longRangeSeries` map and to replace the ledger rows
  // with archive-sourced ranks. `error` entries stand in for "tried,
  // failed" so we don't refetch on every render — the disabled-pill UX
  // is driven off the first failure too.
  const [hlArchiveCache, setHlArchiveCache] = useState<
    Record<string, HlArchiveHistoryResponse | { error: string }>
  >({});
  const [hlArchiveDisabled, setHlArchiveDisabled] = useState(false);

  // The 4 long-range chart pills are a strict subset of the archive's
  // long-window enum, so we coerce once here and pass the narrower type
  // down to the archive fetch + leaderboard. Keeps the rest of the file
  // free of `as` casts at every consumer.
  const longRangeKey: HlArchiveLongWindow | null = (
    LONG_RANGES as readonly ChartRange[]
  ).includes(chartRange)
    ? (chartRange as HlArchiveLongWindow)
    : null;

  useEffect(() => {
    if (!hasLongHistory) return;
    if (!longRangeKey) return;
    if (hlArchiveCache[longRangeKey]) return;
    let cancelled = false;
    fetch(
      `/api/bench/hyperliquid-frontends/history?window=${encodeURIComponent(longRangeKey)}`,
      { cache: "no-store" },
    )
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as
          | HlArchiveHistoryResponse
          | { error: string }
          | null;
        if (cancelled) return;
        if (!res.ok || !body) {
          const err =
            body && "error" in body ? body.error : `http_${res.status}`;
          setHlArchiveCache((c) => ({ ...c, [longRangeKey]: { error: err } }));
          setHlArchiveDisabled(true);
          // Auto-revert the chart range so the user sees data instead of
          // a dead frame. 30d is the longest live window.
          setChartRange("30d");
          return;
        }
        setHlArchiveCache((c) => ({ ...c, [longRangeKey]: body }));
      })
      .catch(() => {
        if (cancelled) return;
        setHlArchiveCache((c) => ({
          ...c,
          [longRangeKey]: { error: "network" },
        }));
        setHlArchiveDisabled(true);
        setChartRange("30d");
      });
    return () => {
      cancelled = true;
    };
  }, [hasLongHistory, longRangeKey, hlArchiveCache]);

  // Derive the chart's `longRangeSeries` prop from the archive cache.
  // The mapped field is chosen based on the active panel so that switching
  // to a users/volume/fees panel also updates the long-range chart Y-axis.
  const hlLongRangeSeries = useMemo(() => {
    if (!hasLongHistory) return undefined;
    // Pick the archive field that matches the active panel metric so the
    // chart shows the right series when a panel (users / volume / fees) is
    // selected and the Prom 90d/1y panel series isn't available.
    const field =
      activePanelId === "users" || activePanelId === "users_7d" || activePanelId === "users_30d"
        ? "users" as const
        : activePanelId === "volume" || activePanelId === "volume_7d" || activePanelId === "volume_30d"
          ? "vol" as const
          : "fees" as const;
    const map: Partial<Record<ChartRange, Record<string, number[]>>> = {};
    for (const w of LONG_RANGES) {
      const cached = hlArchiveCache[w];
      if (!cached || "error" in cached) continue;
      const ts = cached.timeseries_daily ?? {};
      const perBuilder: Record<string, number[]> = {};
      for (const [slug, days] of Object.entries(ts)) {
        perBuilder[slug] = days.map((d) =>
          field === "users" ? (d.users ?? 0) : field === "vol" ? d.vol : d.fees
        );
      }
      map[w] = perBuilder;
    }
    return map;
  }, [hasLongHistory, hlArchiveCache, activePanelId]);

  const hlActiveArchive: HlArchiveHistoryResponse | null = useMemo(() => {
    if (!hasLongHistory || !longRangeKey) return null;
    const cached = hlArchiveCache[longRangeKey];
    if (!cached || "error" in cached) return null;
    return cached;
  }, [hasLongHistory, longRangeKey, hlArchiveCache]);

  const hlArchiveLoading = !!(
    hasLongHistory &&
    longRangeKey &&
    !hlArchiveCache[longRangeKey]
  );

  // Value views (ranked bars) swap each provider's headline p50 for the
  // active panel's scalar so the size tabs work on the default chart,
  // not only on the timeseries view. Providers the panel has no value
  // for (book could not fill the tier) drop out of the ranking, which
  // is the skipped-not-extrapolated rule made visible.
  //
  // Kept ABOVE the `if (!benchmark || !viewBenchmark) return null` early
  // return so this useMemo is called on every render (rules-of-hooks).
  // `tab: false` means data-only, so such a panel must not become the active
  // view by ANY route. The `?view=` seed applies the same rule through
  // resolvePanelView; this is the belt to that braces, because a future entry
  // point into setActivePanelId would otherwise reopen the hole in silence.
  const activePanel =
    benchmark?.metricPanels?.find(
      (p) => p.id === activePanelId && isSelectablePanelView(p),
    ) ?? null;
  // The bars show whatever the active panel's metric selects, which is not
  // always a p50, and the footer said p50 for every view. Bench 268's
  // Settlement time panel is stat="mean" deliberately: block timestamps are
  // whole seconds, so a median there can only read 0, 1 or 2 s and cannot
  // separate two routes. The panel's own description tells the reader to read
  // the mean, and the line under the bars told them it was a median.
  // Why a panel has no rows under the current filter. The chart cannot know,
  // and an unexplained blank box is read as a broken page: bench 268's
  // Settlement time on the Solana tab was reported as a bug when it was the
  // correct answer, because that figure is destination block time minus
  // origin block time on a bridged trade and Solana is the origin side.
  //
  // Distinguishes the two cases the reader cannot: the panel has values but
  // none on this tab, versus the panel has no values anywhere.
  const panelEmptyNote = (() => {
    if (!activePanel) return undefined;
    const vals = activePanel.values ?? {};
    const anywhere = Object.values(vals).some(
      (v) => v != null && Number.isFinite(v),
    );
    const where = [
      effectiveChain,
      effectiveRegion,
      effectiveKind,
      venueView === "all" ? null : venueView.toUpperCase(),
    ]
      .filter((v): v is string => !!v && v !== "all")
      .join(" · ");
    if (!anywhere) {
      return `${activePanel.label} has no measurements yet.`;
    }
    return where
      ? `${activePanel.label} is not measured on ${where}. It is published on the other tabs.`
      : `${activePanel.label} has no measurements under this filter.`;
  })();
  const panelStatLabel = (() => {
    if (!activePanel) return "p50";
    const m = activePanel.metric.match(/\bstat\s*=\s*"([^"]+)"/);
    if (!m) return "value";
    return m[1] === "over10s_pct" ? "share over 10 s" : m[1];
  })();
  const panelViewBenchmark = useMemo(() => {
    if (!viewBenchmark) return null;
    if (!activePanel) return viewBenchmark;
    const vals = activePanel.values ?? {};
    return {
      ...viewBenchmark,
      metric: activePanel.label,
      unit: activePanel.unit ?? viewBenchmark.unit,
      // A panel carries its own direction (First to report: higher is
      // better on a lower-is-better latency bench); without this the
      // ranked chart put 0 % rows first.
      higherIsBetter: activePanel.higherIsBetter ?? viewBenchmark.higherIsBetter,
      results: viewBenchmark.results
        .filter((r) => vals[r.slug] != null && Number.isFinite(vals[r.slug]))
        .map((r) => ({ ...r, ms: { ...r.ms, p50: vals[r.slug] } })),
    };
  }, [viewBenchmark, activePanel]);

  if (!benchmark || !viewBenchmark || !panelViewBenchmark) return null;

  const pendingCls = variantPending
    ? " opacity-40 animate-pulse pointer-events-none"
    : "";
  const pendingLabel = [
    effectiveChain,
    effectiveRegion,
    effectiveKind,
    effectiveTier ? tierOptions.find((t) => t.value === effectiveTier)?.label ?? effectiveTier : null,
    effectiveFees ? "Fees removed" : null,
  ]
    .filter((v): v is string => !!v && v !== "all")
    .join(" · ");
  const isDraft = viewBenchmark.status === "draft";
  const { fieldMin, fieldMedian, fieldMax, tailFrom, tailTo, tailSpread, fieldCount } =
    computeFieldStats(rankedCandidates(viewBenchmark), viewBenchmark.zeroIsAValue);

  // Warm / cold toggle, shown only on the private cohort and only next to the
  // numbers it changes.
  //
  // `keyed-cold` is a tier in the data model because that is how a cohort is
  // expressed, but it is not a third kind of ACCESS: it is the same endpoints
  // on a connection that is never reused. Putting it in the access row read as
  // "Public / Private / a third thing", so page.tsx filters it out of that row
  // and it surfaces here instead.
  //
  // Why the distinction is worth a control at all: a pooled connection is what
  // a long-running backend gets, a fresh one is what a serverless invocation
  // gets, and the gap between them is a TLS handshake. Until 2026-10-08 the
  // bench measured whichever happened to apply and ranked providers on that
  // accident.
  const inKeyedCohort =
    tier === "keyed" || tier === "keyed-cold" || tier === "keyed-heavy";
  const connModeToggle = inKeyedCohort ? (
    <div className="inline-flex shrink-0 items-center rounded-md border border-rule bg-surface overflow-hidden">
      {([
        ["keyed", "Pooled"],
        ["keyed-cold", "Cold start"],
        // Added 2026-11-03. Pooled and Cold start are the same light call in
        // two connection conditions; Heavy is an EXPENSIVE call on the pooled
        // one, a Multicall3 of fifty state reads. The review asked for it
        // because an expensive call "depends on hardware capacity", and
        // toggling here is what shows that: on ethereum dwellir reads 74.49 ms
        // heavy against 74.39 light, so almost no work, while blockmachine
        // reads 129.00 against 106.96.
        ["keyed-heavy", "Heavy"],
      ] as const)
        // Only the modes this spec declares. Heavy exists on the eight EVM
        // chain pages (it is a Multicall3) and not on Solana, where the button
        // used to render anyway: clicking it asked for a variant no harness
        // writes, so the chart stayed greyed on the public cohort for good.
        .filter(([value]) => resolvable.some((t) => t.value === value))
        .map(([value, label]) => (
        <button
          key={value}
          type="button"
          onClick={() => setTier(value)}
          aria-pressed={tier === value}
          title={
            value === "keyed"
              ? "Connection reused, what a long-running backend gets"
              : value === "keyed-cold"
                ? "New connection every call, what a serverless invocation gets"
                : "A Multicall3 of 50 state reads on the pooled connection, so the number carries the node's work and not only the distance to it"
          }
          className={`h-7 px-2 text-[11px] uppercase tracking-wide transition-colors ${
            tier === value
              ? "bg-ink text-paper"
              : "text-ink-muted hover:text-ink hover:bg-paper-soft"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  ) : null;

  const sharedHeaderActions = (
    <>
      {connModeToggle}
      <CsvButton benchmark={viewBenchmark ?? benchmark} range={chartRange} />
      {pageActions}
      <ViewSwitcher allowed={allowedViews} value={view} onChange={setView} />
    </>
  );

  return (
    <>
      {(hasLayerSplit ||
        venueTypeFilter.showRow ||
        filteredChainOptions.length > 0 ||
        regionOptions.length > 0 ||
        kindOptions.length > 0 ||
        tierOptions.length > 0 ||
        feesRemovable ||
        filteredVenueOptions.length > 0) && (
        <div className="mt-8 space-y-3">
          {feesRemovable && (
            <DimensionRow
              label="Trading fees"
              options={FEES_OPTIONS}
              selected={fees}
              onSelect={handleFeesSelect}
            />
          )}
          {venueTypeFilter.showRow && (
            <DimensionRow
              label="Venue type"
              options={[
                { value: "all", label: `All · ${venueTypeFilter.counts.all}` },
                { value: "dex", label: `DEX · ${venueTypeFilter.counts.dex}` },
                { value: "cex", label: `CEX · ${venueTypeFilter.counts.cex}` },
              ]}
              selected={venueView}
              onSelect={venueTypeFilter.select}
            />
          )}
          {venueViewEmpty && (
            <div className="text-[12px] text-ink-muted" role="status">
              No {venueView.toUpperCase()} venue has a reading on this view.
              Set Venue type to All to see every venue.
            </div>
          )}
          {tierOptions.length > 0 && (
            <DimensionRow
              label={dimensionLabels?.tier ?? "Access"}
              options={tierOptions}
              selected={tier ?? headlineTier}
              onSelect={setTier}
              metaByValue={Object.fromEntries(
                tierOptions
                  .map((o) => [
                    o.value,
                    summarizeScoped(
                      variantMap[
                        variantKey(effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, tierParam(o.value), effectiveBucket, effectiveFees)
                      ],
                    ),
                  ])
                  .filter(([, v]) => v !== null) as [string, ChainMeta][]
              )}
            />
          )}
          {hasLayerSplit && (
            <DimensionRow
              label="Layer"
              options={[
                { value: "l1", label: `L1 · ${layerCounts.l1}` },
                { value: "l2", label: `L2 · ${layerCounts.l2}` },
              ]}
              selected={layer}
              onSelect={(v) => setLayer(v as ProviderLayer)}
            />
          )}
          {filteredVenueOptions.length > 0 && (
            <DimensionRow
              label={dimensionLabels?.venue ?? "Venue"}
              options={filteredVenueOptions}
              selected={venue ?? fallbackVenue}
              onSelect={(v) => { setVenue(v); setChain(null); }}
              metaByValue={Object.fromEntries(
                filteredVenueOptions
                  .map((o) => [
                    o.value,
                    summarizeScoped(
                      variantMap[variantKey(effectiveChain, effectiveRegion, effectiveKind, o.value, effectiveTier, effectiveBucket, effectiveFees)],
                    ),
                  ])
                  .filter(([, v]) => v !== null) as [string, ChainMeta][]
              )}
            />
          )}
          {bucketOptions.length > 0 && (
            <DimensionRow
              label={dimensionLabels?.bucket ?? "Trade size"}
              options={bucketOptions}
              selected={bucket ?? fallbackBucket}
              onSelect={setBucket}
              metaByValue={Object.fromEntries(
                bucketOptions
                  .map((o) => [
                    o.value,
                    summarizeScoped(
                      variantMap[variantKey(effectiveChain, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, o.value, effectiveFees)],
                    ),
                  ])
                  .filter(([, v]) => v !== null) as [string, ChainMeta][]
              )}
            />
          )}
          {kindOptions.length > 0 && (
            <DimensionRow
              label={dimensionLabels?.kind ?? "Kind"}
              options={kindOptions}
              selected={kind ?? fallbackKind}
              onSelect={setKind}
              metaByValue={Object.fromEntries(
                kindOptions
                  .map((o) => [
                    o.value,
                    summarizeScoped(
                      variantMap[variantKey(effectiveChain, effectiveRegion, o.value, effectiveVenue, effectiveTier, effectiveBucket, effectiveFees)],
                    ),
                  ])
                  .filter(([, v]) => v !== null) as [string, ChainMeta][]
              )}
            />
          )}
          {filteredChainOptions.length > 0 && (
            <DimensionRow
              label={dimensionLabels?.chain ?? "Chain"}
              options={filteredChainOptions}
              selected={chain ?? fallbackChain}
              onSelect={setChain}
              metaByValue={Object.fromEntries(
                filteredChainOptions
                  .map((o) => [
                    o.value,
                    summarizeScoped(variantMap[variantKey(o.value, effectiveRegion, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket, effectiveFees)]),
                  ])
                  .filter(([, v]) => v !== null) as [string, ChainMeta][]
              )}
            />
          )}
          {regionOptions.length > 0 && (
            <DimensionRow
              label={dimensionLabels?.region ?? "Region"}
              options={regionOptions}
              selected={region ?? fallbackRegion}
              onSelect={setRegion}
              metaByValue={Object.fromEntries(
                regionOptions
                  .map((o) => [
                    o.value,
                    summarizeScoped(variantMap[variantKey(effectiveChain, o.value, effectiveKind, effectiveVenue, effectiveTier, effectiveBucket, effectiveFees)]),
                  ])
                  .filter(([, v]) => v !== null) as [string, ChainMeta][]
              )}
            />
          )}
          {showChartRegionRow && (
            <DimensionRow
              label="Region"
              options={chartRegionOptions}
              selected={chartRegion}
              onSelect={setChartRegion}
            />
          )}
          {variantPending && !feesUnpublished && (
            <div className="flex items-center gap-2 text-[12px] text-ink-muted" role="status">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              Loading {pendingLabel || "filtered"} data, showing{" "}
              {placeholderNote} meanwhile
            </div>
          )}
          {feesUnpublished && (
            <div className="text-[12px] text-ink-muted" role="status">
              Figures with trading fees removed are not published yet.
              Showing {placeholderNote}; the page checks again every minute.
            </div>
          )}
        </div>
      )}

      {!isDraft && !venueViewEmpty && benchmark.unit !== "count" && (() => {
        // For higher-is-better benches (e.g. HL frontends USD revenue), the
        // "best" headline is the max value, not the min. Latency benches keep
        // the original min=best mapping.
        const higherIsBetter = benchmark.higherIsBetter === true;
        const bestValue = higherIsBetter ? fieldMax : fieldMin;
        const worstValue = higherIsBetter ? fieldMin : fieldMax;
        const noneRanked = fieldCount === 0;
        return (
          <dl className={"mt-10 card rounded-xl grid grid-cols-2 sm:flex sm:flex-wrap divide-y divide-x sm:divide-y-0 divide-rule overflow-hidden" + pendingCls}>
            <SummaryStat
              label="Best"
              hint={noneRanked ? "none ranked" : `of ${fieldCount} ranked ${nounFor(viewBenchmark, fieldCount)}`}
              value={noneRanked ? "-" : fmtHeadline(
                bestValue,
                viewBenchmark,
                viewBenchmark.results.find((r) => r.ms.p50 === bestValue)?.slug,
              )}
            />
            <SummaryStat
              label="Median"
              value={noneRanked ? "-" : fmtUnit(fieldMedian, benchmark.unit)}
            />
            <SummaryStat
              label="Worst"
              value={noneRanked ? "-" : fmtUnit(worstValue, benchmark.unit)}
            />
            <SummaryStat
              label="p99 spread"
              value={tailSpread > 0 ? `${tailSpread.toFixed(1)}×` : "-"}
              hint={
                tailSpread > 0
                  ? `${fmtUnit(tailFrom, benchmark.unit)} → ${fmtUnit(tailTo, benchmark.unit)}`
                  : undefined
              }
            />
          </dl>
        );
      })()}

      {!isDraft && (
        <>
          <div className={"mt-8 card-soft rounded-xl p-4 sm:p-6 lg:p-8" + pendingCls}>
            {/* Each chart owns its header row and accepts a headerActions
                slot. We pass the ViewSwitcher there so the control sits
                on the same baseline as the chart's own title text -
                consistent across all views, no separate row reserved,
                no absolute overlay that risks clipping the legend or
                action buttons each chart already has on the right. */}
            <div
              className="min-h-[260px] transition-opacity duration-200"
              style={{ opacity: viewMounted ? 1 : 0 }}
            >
              {view === "countLeaderboard" && (
                <CountLeaderboard
                  benchmark={viewBenchmark}
                  headerActions={<>{sharedHeaderActions}</>}
                />
              )}
              {view === "rankedBar" && (
                <>
                  {(() => {
                    const tabPanels = (benchmark.metricPanels ?? []).filter(
                      (p) => p.tab !== false,
                    );
                    return tabPanels.length > 0 ? (
                      <MetricViewTabs
                        panels={tabPanels}
                        mainLabel={benchmark.panelMainLabel ?? benchmark.metric}
                        mainDescription={benchmark.panelMainDescription}
                        activeId={activePanelId}
                        onSelect={setActivePanelId}
                        hideMain={hideHeadline}
                      />
                    ) : null;
                  })()}
                <RankedBarChart
                  benchmark={panelViewBenchmark}
                  rankedFrom={viewBenchmark}
                  excluded={excluded}
                  onToggleExclude={toggleExclude}
                  onResetExcluded={resetExcluded}
                  disableTopN={hasLayerSplit}
                  topNControl={topNControl}
                  headerActions={<>{sharedHeaderActions}</>}
                  statLabel={panelStatLabel}
                  emptyNote={panelEmptyNote}
                />
                </>
              )}
              {view === "distribution" && (
                <DistributionChart
                  benchmark={viewBenchmark}
                  excluded={excluded}
                  onToggleExclude={toggleExclude}
                  onResetExcluded={resetExcluded}
                  disableTopN={hasLayerSplit}
                  topNControl={topNControl}
                  headerActions={<>{sharedHeaderActions}</>}
                />
              )}
              {view === "donut" && (
                <DonutChart
                  benchmark={viewBenchmark}
                  excluded={excluded}
                  onToggleExclude={toggleExclude}
                  disableTopN={hasLayerSplit}
                  topNControl={topNControl}
                  headerActions={<>{sharedHeaderActions}</>}
                />
              )}
              {view === "timeseries" && (
                <>
                  {(() => {
                    const tabPanels = (benchmark.metricPanels ?? []).filter(
                      (p) => p.tab !== false,
                    );
                    return tabPanels.length > 0 ? (
                      <MetricViewTabs
                        panels={tabPanels}
                        mainLabel={benchmark.panelMainLabel ?? benchmark.metric}
                        mainDescription={benchmark.panelMainDescription}
                        activeId={activePanelId}
                        onSelect={setActivePanelId}
                        hideMain={hideHeadline}
                      />
                    ) : null;
                  })()}
                  <TimeSeriesChart
                    benchmark={viewBenchmark}
                    region={
                      regionOptions.length > 0
                        ? (region ?? fallbackRegion ?? undefined)
                        : showChartRegionRow
                          ? chartRegion
                          : undefined
                    }
                    chain={effectiveChain ?? undefined}
                    tier={effectiveTier ?? undefined}
                    kind={effectiveKind ?? undefined}
                    bucket={effectiveBucket ?? undefined}
                    venue={effectiveVenue ?? undefined}
                    fees={shownFees ?? undefined}
                    key={shownFees ?? "included"}
                    excluded={excluded}
                    onToggleExclude={toggleExclude}
                    onResetExcluded={resetExcluded}
                    disableTopN={hasLayerSplit}
                  topNControl={topNControl}
                    headerActions={<>{sharedHeaderActions}</>}
                    seriesOverride={activePanel?.seriesByProvider}
                    seriesOverride7d={activePanel?.seriesByProvider7d}
                    seriesOverride30d={activePanel?.seriesByProvider30d}
                    activePanelId={activePanel?.id ?? null}
                    metricLabelOverride={activePanel?.label}
                    unitOverride={activePanel?.unit}
                    higherIsBetterOverride={activePanel?.higherIsBetter}
                    range={chartRange}
                    onRangeChange={setChartRange}
                    longRangeSeries={hasLongHistory ? hlLongRangeSeries : undefined}
                    longRangeDisabled={hasLongHistory ? hlArchiveDisabled : undefined}
                    longRangeDisabledTitle={
                      hasLongHistory
                        ? "Archive temporarily unavailable"
                        : undefined
                    }
                  />
                  {activePanel?.description && (
                    <p className="mt-3 text-[12px] text-ink-muted max-w-2xl">
                      {activePanel.description}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>

          {benchmark.stackedShare && (
            <StackedShareChart slug={benchmark.slug} />
          )}

          {/* Chain RPC pages lead with the endpoints. The searcher typing
              "arbitrum rpc" wants a URL to paste into a wallet; the ranking
              is why they should trust this one. Everywhere else the cohort
              block stays below the ledger, where it reads as an appendix.
              Measured 2026-09-22: the first endpoint URL sat at word 423
              and the 115 chain pages shared 0.53 of their first 300 words. */}
          {!effectiveTier && endpointsFirst && headlineCohortBlock}

          <ProviderFootnotes benchmark={viewBenchmark} className="mt-8" />

          <div className={"mt-8 card-soft rounded-xl p-4 sm:p-6 lg:p-8" + pendingCls}>
            {hasLongHistory && longRangeKey ? (
              <>
                <p className="label-mono text-ink-faint mb-4">
                  Product ledger · {longRangeKey} archive
                </p>
                <HlArchiveLeaderboard
                  window={longRangeKey}
                  payload={hlActiveArchive}
                  loading={hlArchiveLoading}
                  knownProviders={viewBenchmark.results.map((r) => ({
                    slug: r.slug,
                    name: r.name,
                  }))}
                />
              </>
            ) : (
              <>
                <h2 className="label-mono text-ink-faint mb-4">
                  {viewBenchmark.unit === "count"
                    ? "Product ledger"
                    : activePanel
                      ? `Product ledger · sorted by ${activePanel.label}`
                      : viewBenchmark.ledgerColumns?.length
                        ? `Product ledger · sorted by ${viewBenchmark.ledgerColumns[0].label}`
                        : "Product ledger · sorted by p50"}
                </h2>
                <LedgerTable benchmark={viewBenchmark} activePanel={activePanel} topN={topN} />
                {/* Visible freshness stamp next to the numbers. Answer
                    engines quote data far more readily when the page says
                    when it was measured. Uses the harness's lastRunAt
                    (real data timestamp), not build time. */}
                {asOfUtc && (
                  <p className="mt-3 text-[11px] text-ink-faint">
                    Data as of{" "}
                    <time dateTime={benchmark.lastRunAt}>{asOfUtc}</time>,
                    refreshed continuously.
                  </p>
                )}
              </>
            )}
          </div>
          {benchmark.dataCredit && (
            <p className="mt-2 text-[11px] text-ink-muted">
              <LinkifiedText text={benchmark.dataCredit} />
            </p>
          )}

          {viewBenchmark.unit !== "count" &&
            Object.keys(benchmark.extras.regions).length > 0 && (
              <div className={"mt-8 card-soft rounded-xl p-4 sm:p-6 lg:p-8" + pendingCls}>
                <h2 className="label-mono text-ink-faint mb-4">By region</h2>
                <RegionGrid benchmark={viewBenchmark} />
              </div>
            )}
          {!effectiveTier && !endpointsFirst && headlineCohortBlock}
        </>
      )}
    </>
  );
}

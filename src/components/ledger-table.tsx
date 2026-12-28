"use client";

import { useMemo, useState } from "react";
import { rateDecimals, successTitle } from "@/lib/sample-precision";
import { rowHref } from "@/lib/row-link";
import { barScale, crossesZero, deltaFromField, fieldMean, sortableValue } from "@/lib/ledger-value";

import Link from "next/link";
import { ChevronDown, ChevronUp } from "lucide-react";
import type {
  Benchmark,
  LedgerColumn,
  MetricPanel,
  ProviderResult,
} from "@/types/benchmark";
import { ChainCoverageChip } from "@/components/chain-coverage-chip";
import { EmbedBadgeButton } from "@/components/embed-badge-button";
import { Hint } from "@/components/hint";
import { STICKY_HEADING } from "@/components/not-ranked-divider";
import { Sparkline } from "@/components/sparkline";
import { ProviderLogo } from "@/components/provider-logo";
import { FootnoteMark } from "@/components/provider-footnotes";
import { ProviderTypeBadge } from "@/components/provider-type-badge";
import { fmtHeadline, fmtUnit } from "@/lib/format";
import { buildProviderColors } from "@/lib/series-colors";
import { MIN_DISPLAY_SUCCESS_PCT } from "@/lib/provider-filters";
import {
  LEADER_MIN_SUCCESS_PCT,
  NO_SUCCESS_FIGURE,
  declaredHeading,
  notRankedHeading,
  rankedFirst,
  rankedSlugs,
  successFloorReason,
} from "@/lib/citation";
import { isRegion } from "@/lib/brand";
import { isAll } from "@/lib/dimensions";

// Hyperliquid frontends bench surfaces builder addresses that aren't
// yet in /opt/hl-bench/builders.json with a raw hex slug. Mirrors the
// HEX_ADDRESS_SLUG regex in src/lib/providers.ts (the /products route
// blacklist) — kept inline because providers.ts is server-only (it
// imports unstable_cache + the bench loaders) and pulling it into
// this client component breaks the build.
const HEX_ADDRESS_SLUG = /^0x[a-f0-9]+$/;
function isHexAddressSlug(slug: string): boolean {
  return HEX_ADDRESS_SLUG.test(slug.toLowerCase());
}

/** Absolute count of failed probes in the 24h window, derived from the
 *  fields the ledger already has (no new data): sample size × failure
 *  rate. Null when the row has no sampleSize or no success rate,
 *  rendered as "—" and sorted to the bottom. */
function errorCount(r: ProviderResult): number | null {
  if (r.sampleSize == null || r.successRate == null) return null;
  return Math.round(r.sampleSize * (1 - r.successRate / 100));
}

/** The success percentage as its sample can support it, and what it rests on.
 *  See src/lib/sample-precision.ts: this column used to print two decimals
 *  regardless, so four bridges with ~70 executions a week all read 100.00%. */
function fmtSuccess(r: ProviderResult): string {
  if (r.successRate == null) return "—";
  return `${r.successRate.toFixed(rateDecimals(r.sampleSize))}%`;
}
function successTooltip(r: ProviderResult): string | undefined {
  if (r.successRate == null) return "No success figure in this window.";
  return successTitle(r.successRate, r.sampleSize);
}

/** Sort keys exposed by the header click handlers. `null` (the default)
 *  means "use the bench's natural sort" — pickValue + higherIsBetter —
 *  which is what callers, OG renders, and share cards depend on. Any
 *  non-null key takes over and the comparator routes through
 *  pickSortValue instead. Custom-column slots are keyed by their index
 *  in benchmark.ledgerColumns to keep the type narrow without smuggling
 *  the full column object through state. */
type SortKey =
  | "name"
  | "p50"
  | "p90"
  | "p99"
  | "mean"
  | "value"
  | "delta"
  | "success"
  | "errors"
  | "slot_p50"
  | `col_${number}`;

type SortDir = "asc" | "desc";

type Props = {
  benchmark: Benchmark;
  /** When the bench page has a companion-panel tab selected on the
   *  chart, the ledger mirrors it so chart + table show the same
   *  providers in the same order. When null/undefined the ledger uses
   *  the headline p50 metric. */
  activePanel?: MetricPanel | null;
  topN?: number | null;
  /** Active dimension filters on the bench page. Passed through to the
   *  per-row Embed CTA so the generated snippet/badge stay scoped to what
   *  the reader is looking at. "all" sentinels are normalized to null. */
  scopeChain?: string | null;
  scopeRegion?: string | null;
  scopeKind?: string | null;
};

/** Access tier the row's badge must be scoped to: the row's cohort when
 *  it is not the bench's headline one (a keyed provider on an RPC page),
 *  else nothing, so the public rows keep their unscoped badge URL. */
function embedTierOf(b: Benchmark, r: ProviderResult): string | null {
  const tiers = b.dimensions?.tier ?? [];
  if (tiers.length === 0 || !r.tier) return null;
  const headline = b.aggregateFilters?.tier ?? tiers[0].value;
  return r.tier === headline ? null : r.tier;
}

/**
 * Dense KPI ledger. every provider rendered in its signature color
 * (matched to the time-series chart) so a reader can scan rows and lines
 * without re-reading the legend. The colour assignment is purely an aid
 * to recognition; sort order remains mechanical (ascending p50) and no
 * row is highlighted as the "winner".
 */
// The tooltip on an unranked row. "Provisional" and "Pre-TGE" have reasons
// of their own; every other label is a spec's statement that the row does
// not compete on the same ground (an on-chain feed beside market-data APIs,
// an RFQ venue beside routers). That tooltip used to say every such row had
// "no headline value by design", which is false for most of them.
function joinsWhen(reason: string): string {
  return reason === NO_SUCCESS_FIGURE ? "is measured" : `reaches ${LEADER_MIN_SUCCESS_PCT} %`;
}

function unrankedHint(label: string | undefined): string {
  if (label === "Provisional") {
    // No example here on purpose. This used to end with "one chain's few
    // swaps carrying most of a pooled median, for example", which is bench
    // 268's situation and describes nothing on any other board: beside a
    // capability matrix a reader is told about swaps and medians that are not
    // on the page. The example was there to make an abstract sentence
    // concrete, and an example that is wrong for most benches is worse than
    // none, because it reads as the explanation and sends the reader looking
    // for a column that does not exist.
    //
    // Each bench's gate measures something different, and the only place that
    // can say what is the bench's own methodology, so this points there
    // rather than inventing a case.
    return "Measured, not ranked: the figure stands, but it rests on a sample this bench's own gate finds too small to rank. The gate and what it counts are in the methodology. The row takes a rank as soon as the gate opens.";
  }
  if (label === "Pre-TGE") {
    return "Listed for its measured activity only. This member has no headline value by design (for example a perp DEX with no token yet cannot have a price to fees ratio), so it is never ranked and never named a leader.";
  }
  return "Measured and published with its own numbers, but kept out of the ranking and never named a leader: the label says what sets it apart from the ranked rows, and the methodology explains it.";
}

export function LedgerTable({
  benchmark,
  activePanel,
  topN,
  scopeChain = null,
  scopeRegion = null,
  scopeKind = null,
}: Props) {
  const { results, extras } = benchmark;
  // Drop "all" sentinels so the snippet/badge URL stays unscoped instead
  // of carrying ?chain=all (which the badge route 400s on).
  const embedChain = scopeChain && !isAll(scopeChain) ? scopeChain : null;
  const embedRegion = scopeRegion && !isAll(scopeRegion) ? scopeRegion : null;
  const embedKind = scopeKind && !isAll(scopeKind) ? scopeKind : null;
  const unit = activePanel?.unit ?? benchmark.unit;
  const higherIsBetter = activePanel?.higherIsBetter ?? benchmark.higherIsBetter;
  const panelActive = !!activePanel;
  // Cost/percentage/count benches don't have a distribution to summarise —
  // p50/p90/p99 collapse to the same number and the header "Latency
  // aggregates" reads as a template bug on a USD leaderboard.
  const isLatencyUnit = unit === "ms" || unit === "s" || unit === "sec" || unit === "slots";
  const singleValueColumn = !isLatencyUnit && !panelActive;
  // Custom column mode: benches that repurpose the p50/p90/p99/mean slots
  // (USD revenue leaderboards) declare ledger_columns in their YAML so
  // every column carries an honest label + unit, and panel-backed columns
  // (e.g. unique users) surface inline instead of behind a tab click.
  // Disabled while a panel tab is active — the panel sort already owns
  // the table and the aggregate columns are dashed out.
  const customCols = !panelActive ? benchmark.ledgerColumns : undefined;
  // Five or more declared columns (perp P/F, terminal fill quality) do not
  // fit next to the name, tag, embed button, delta and error columns on a
  // laptop: the card scrolled sideways at 1400 px. Dense mode drops the
  // derived delta and error columns (the declared columns carry the
  // story), tightens cell padding and keeps the tag and embed button for
  // xl screens.
  const dense = !!customCols && customCols.length >= 5;
  // Reliability columns (Success, Errors) only when the success query is a
  // probe success rate; a publication gate reads 100 % or 0 % everywhere.
  const showRel = benchmark.ledgerReliability !== false;
  const cellPad = dense ? "px-2" : "px-3";
  const panelById = useMemo(
    () => new Map((benchmark.metricPanels ?? []).map((p) => [p.id, p])),
    [benchmark.metricPanels],
  );
  const secondary = customCols ? undefined : results[0]?.secondary?.label;

  // Resolve one custom column's value for a row. Slot columns read the
  // repurposed headline slots; panel columns read the panel's values map
  // (null when the provider returned no data for that metric this cycle).
  const colValue = (r: ProviderResult, col: LedgerColumn): number | null => {
    if (col.slot) return r.ms[col.slot] ?? null;
    const v = panelById.get(col.panel ?? "")?.values[r.slug];
    return v != null && Number.isFinite(v) ? v : null;
  };
  const colUnit = (col: LedgerColumn): string =>
    col.unit ??
    (col.panel ? (panelById.get(col.panel)?.unit ?? unit) : unit);

  // Clickable column sort. Defaults to null so the natural per-bench
  // ordering (pickValue + higherIsBetter) keeps driving the table — this
  // is the order OG images, share cards, and snapshot tests all expect.
  // A non-null sortKey takes over and routes the comparator through
  // pickSortValue with the chosen direction.
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  // Timeframe toggle. Columns that declare `windows` (7d/30d panel-id
  // sources) flip to the selected window's values; columns without keep
  // their 24h figure and the header says so. Rendered only when at least
  // one column declares windows.
  const [windowKey, setWindowKey] = useState<"24h" | "7d" | "30d">("24h");
  const hasWindows = !!customCols?.some(
    (c) => c.windows && Object.keys(c.windows).length > 0,
  );
  const colValueW = (r: ProviderResult, col: LedgerColumn): number | null => {
    if (windowKey !== "24h" && col.windows?.[windowKey]) {
      const v = panelById.get(col.windows[windowKey])?.values[r.slug];
      return v != null && Number.isFinite(v) ? v : null;
    }
    return colValue(r, col);
  };
  // A daily-cadence bench relabels the base window ("last closed day"
  // instead of "24h") via the spec's chart.window_label.
  const baseWindowLabel = benchmark.chart?.windowLabel ?? "24h";
  const colLabel = (col: LedgerColumn): string => {
    if (!hasWindows) return col.label;
    const w = windowKey !== "24h" && col.windows?.[windowKey] ? windowKey : baseWindowLabel;
    return `${col.label} (${w})`;
  };

  // Single source of value per row — headline slot p50, the active
  // window's first custom column, or `panel.values[slug]` when a panel
  // tab is active. Used for sort, filter, the inline data bar, and the
  // displayed value in the headline column.
  // The honest value, which can be absent. A panel holds one figure per
  // provider and a provider we could not ask has none; coercing that to 0
  // publishes a refusal nobody gave. Bench 311 renders its capability
  // figures as columns for exactly this reason, and said so in its
  // methodology rather than fixing it here.
  //
  // Columns already distinguish the two: a custom cell renders "-" when its
  // value is null. This brings the panel path to the same convention.
  const pickValueOrNull = (r: ProviderResult): number | null => {
    if (activePanel) return activePanel.values[r.slug] ?? null;
    if (customCols) return colValueW(r, customCols[0]) ?? null;
    return r.ms.p50;
  };
  // Numeric form for the places that need a scalar and have no way to
  // express absence: sort position, the data-bar scale. Missing sorts as
  // the worst value rather than the best, which is what 0 was doing on a
  // higher-is-better board.
  const pickValue = (r: ProviderResult): number =>
    sortableValue(pickValueOrNull(r), higherIsBetter);
  // Detected from the first provider's results — if ANY provider declares
  // slot_p50/slot_p99 in its YAML queries, every row gets the column (with
  // "-" for providers that don't declare it). Used by Solana-native benches
  // where slot_delta is the canonical metric and ms is wall-clock derived.
  const hasSlots = !customCols && results.some((r) => r.slots != null);
  // Drop unscored providers (availability=unavailable AND p50=0). They
  // stay in the underlying spec so /products/<slug> pages still resolve
  // and SEO coverage holds, but they're noise in a "ranked by performance"
  // ledger. Mirrors the filter the ranked-bar chart applies above so the
  // two surfaces tell the same story.
  // Sort by p50; unavailable rows with non-zero p50 (rare, e.g. cached
  // values served while a brief Prom outage was recovering) still get
  // pushed to the bottom.
  // Drop rows with no headline-metric value. Catches three flavours
  // collapsed into a single check:
  //   1. true unavailable (Prom returned nothing, augmented as zero)
  //   2. backstop-promoted rows that flipped availability=live based on
  //      companion-panel data but still have p50=0 on the headline
  //   3. rare genuine zero (e.g. a builder that levied zero fees in the
  //      24h window). Edge case — acceptable cost to keep the leaderboard
  //      free of "0% / -100% Δ field" rows that read as broken to the
  //      first-time visitor.
  // The chart's panel tabs still surface those providers via
  // seriesByProvider when the reader switches metric, so coverage isn't
  // lost — only the noisy ledger rows are pruned.

  // Map a sort key to a comparable scalar (or string for "name"). Numbers
  // missing for a row sort to -Infinity / +Infinity depending on direction
  // so empty cells consistently land at the bottom.
  const pickSortValue = (
    r: ProviderResult,
    k: SortKey,
  ): number | string => {
    if (k === "name") return r.name.toLowerCase();
    if (k === "value") {
      const v = pickValueOrNull(r);
      return v != null && Number.isFinite(v) ? v : -Infinity;
    }
    if (k === "p50") return r.ms.p50;
    if (k === "p90") return r.ms.p90;
    if (k === "p99") return r.ms.p99;
    if (k === "mean") return r.ms.mean ?? -Infinity;
    if (k === "delta") return deltaForSort(r);
    if (k === "success") return r.successRate ?? -Infinity;
    if (k === "errors") return errorCount(r) ?? -Infinity;
    if (k === "slot_p50") return r.slots?.p50 ?? Infinity;
    if (k.startsWith("col_")) {
      const idx = Number(k.slice(4));
      const col = customCols?.[idx];
      if (!col) return -Infinity;
      const v = colValueW(r, col);
      return v != null ? v : -Infinity;
    }
    return 0;
  };

  // Toggle direction on the active header, otherwise switch to the new
  // header and default to descending. Descending is the more natural
  // first-click read for nearly every column (largest revenue, slowest
  // latency, highest success) — for ascending the reader clicks twice.
  const handleHeaderClick = (k: SortKey) => {
    if (sortKey === k) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(k);
      setSortDir("desc");
    }
  };

  // Unresponsive cohort members: probed every cycle, (nearly) every call
  // fails, so no latency percentile exists in the current view. Rendered
  // as unranked, muted rows pinned BELOW the ranked field — visible with
  // their success rate instead of silently vanishing when Prom staleness
  // drops the latency series — and excluded from ranks, the field mean,
  // and the data-bar scale so they can't distort any claim above.
  const unresponsiveRows = [...results]
    .filter((r) => r.unresponsive)
    .sort((a, b) => (b.successRate ?? -Infinity) - (a.successRate ?? -Infinity));

  // Spec-declared unranked members (provider.unranked, e.g. "Pre-TGE" on
  // a valuation bench): no headline value by design. Listed below the
  // ranked field with their companion-panel values, ordered by the
  // first panel-backed column so the block reads like a mini ledger.
  const unrankedRows = (() => {
    const rows = results.filter((r) => !!r.unrankedLabel && !r.unresponsive);
    // Sort key: the first panel-backed column that actually has a value
    // for these rows (ratio columns are empty for them by definition; the
    // fees column is the one that carries their story).
    const col = customCols?.find(
      (c) => c.panel && rows.some((r) => colValueW(r, c) != null),
    );
    return rows.sort((a, b) => {
      const av = col ? (colValueW(a, col) ?? -Infinity) : 0;
      const bv = col ? (colValueW(b, col) ?? -Infinity) : 0;
      return bv - av;
    });
  })();

  const rankableRows = results.filter((r) => {
    // Unresponsive and unranked rows render in their own blocks below.
    if (r.unresponsive || r.unrankedLabel) return false;
    // Sample-health gate. Rows tagged "insufficient" by the load path
    // (sampleSize < 0.1 × expectedN) drop out of the ranking entirely
    // so the leaderboard cannot assert a position from a wildly
    // undersized field. "low" rows stay; the row renderer shows them
    // with a soft pill instead.
    if (r.dataConfidence === "insufficient") return false;
    // Success-rate gate. Prometheus gauges retain the last measured
    // value when the harness fails, so a row with a stale non-zero p50
    // but 0 % real success rate would otherwise rank as #1 on a
    // lower-is-better bench. Excluded rows join unresponsiveRows for
    // display; they are not silently hidden.
    if ((r.successRate ?? 100) < MIN_DISPLAY_SUCCESS_PCT) return false;
    if (activePanel) {
      const v = activePanel.values[r.slug];
      return v != null && Number.isFinite(v) && v !== 0;
    }
    // Prune only all-zero rows (dead latency providers emit 0s).
    // Comparing with > 0 dropped legitimately NEGATIVE rows on signed
    // benches: perp-funding's OKX (paid on ETH, BTC and SOL, all three
    // slots negative) vanished from the ledger while leading the chart.
    // The mean slot counts too: on rwa-yield-accuracy the three
    // percentile slots are deviations, all 0 for a token tracking its
    // reference exactly, while mean holds the delivered yield.
    // ...unless the bench says 0 is an answer. A free tier that serves
    // the workload costs nothing, and dropping it let the page call a
    // paid provider the cheapest.
    if (benchmark.zeroIsAValue) return true;
    return r.ms.p50 !== 0 || r.ms.p90 !== 0 || r.ms.p99 !== 0 || (r.ms.mean ?? 0) !== 0;
  });
  const ranked = rankedSlugs(benchmark);
  const fieldInputs = rankableRows.filter((r) => ranked.has(r.slug)).map((r) => pickValueOrNull(r));
  const fieldCrossesZero = crossesZero(fieldInputs);
  const fieldMeanRaw = fieldCrossesZero ? 0 : fieldMean(fieldInputs);
  const deltaForSort = (r: ProviderResult): number =>
    deltaFromField(pickValueOrNull(r), fieldMeanRaw) ?? -Infinity;
  const deltaSortable = fieldMeanRaw !== 0;
  const sortableKeys = new Set<SortKey>([
    "name",
    ...(customCols
      ? customCols.map((_, idx) => `col_${idx}` as SortKey)
      : panelActive || singleValueColumn
        ? (["value"] as const)
        : (["p50", "p90", "p99", "mean"] as const)),
    ...(!dense && deltaSortable ? (["delta"] as const) : []),
    ...(showRel ? (["success"] as const) : []),
    ...(!dense && showRel ? (["errors"] as const) : []),
    ...(hasSlots ? (["slot_p50"] as const) : []),
  ]);
  const activeSortKey = sortKey != null && sortableKeys.has(sortKey) ? sortKey : null;
  const shownRows = [...rankableRows]
    .sort((a, b) => {
      // Default branch: preserve the EXACT comparator that shipped before
      // sortable columns. OG renders, share cards, and snapshot tests all
      // pin against this ordering — diverging here breaks them silently.
      if (activeSortKey == null) {
        const av = pickValue(a);
        const bv = pickValue(b);
        return higherIsBetter ? bv - av : av - bv;
      }
      const av = pickSortValue(a, activeSortKey);
      const bv = pickSortValue(b, activeSortKey);
      const dir = sortDir === "asc" ? 1 : -1;
      if (typeof av === "string" && typeof bv === "string") {
        return av.localeCompare(bv) * dir;
      }
      const na = typeof av === "number" ? av : 0;
      const nb = typeof bv === "number" ? bv : 0;
      return (na - nb) * dir;
    });
  const sortedAll = rankedFirst(shownRows, ranked);
  const sorted = topN == null ? sortedAll : sortedAll.slice(0, topN);
  const rankedShown = sorted.filter((r) => ranked.has(r.slug));
  const notRankedShown = sorted.filter((r) => !ranked.has(r.slug));
  const colors = useMemo(() => buildProviderColors(results), [results]);

  // Sparkline scale must follow the active source. When a panel tab is
  // selected the ledger pulls series from panel.seriesByProvider (e.g.
  // last-fill-age in seconds, 0–thousands) instead of extras.series24h
  // (the headline metric, often a few bps or ms). Reusing the headline
  // min/max projects panel values wildly out of bounds and the trend
  // column renders vertical streaks running off the row.
  const sparkSource = activePanel?.seriesByProvider ?? extras.series24h;
  // Nulls (empty Prom buckets in dense series) carry no magnitude and
  // must not touch the shared sparkline scale.
  const allSeries = Object.values(sparkSource)
    .flat()
    .filter((v): v is number => v != null);
  const sparkMin = allSeries.length ? Math.min(...allSeries) : 0;
  const sparkMax = allSeries.length ? Math.max(...allSeries) : 1;

  const maxValue = barScale(sorted.map((r) => pickValueOrNull(r)));
  const columnCount =
    (customCols
      ? 7 + customCols.length - (dense ? 2 : 0) - (showRel ? 0 : 1)
      : panelActive || singleValueColumn
        ? 8
        : 11) +
    (hasSlots ? 1 : 0) +
    (secondary ? 1 : 0);
  const renderUnranked = (r: ProviderResult) => (
    <Row
      key={r.slug}
      r={r}
      i={-1}
      unit={unit}
      value={pickValueOrNull(r)}
      fieldValue={fieldMeanRaw}
      maxValue={maxValue}
      panelActive={panelActive}
      singleValueColumn={singleValueColumn}
      hasSecondary={!!secondary}
      hasSlots={hasSlots}
      dense={dense}
      // Headline stays empty (that is the point); the panel-backed
      // columns carry the row's real numbers (fees, OI, ...).
      customCells={customCols?.map((c, idx) => ({
        v: idx === 0 ? null : colValueW(r, c),
        unit: colUnit(c),
      }))}
      series={[]}
      sparkMin={sparkMin}
      sparkMax={sparkMax}
      color={colors.get(r.slug) ?? "var(--color-ink-soft)"}
      benchmark={benchmark}
      embedChain={embedChain}
      embedRegion={embedRegion}
      embedKind={embedKind}
    />
  );
  const isProvisional = (r: ProviderResult) => r.unrankedLabel === "Provisional";
  const provisionalRows = unrankedRows.filter(isProvisional);
  const labelledRows = unrankedRows.filter((r) => !isProvisional(r));
  const notRankedGroup = notRankedShown.length + provisionalRows.length > 0;
  const groupHeading = (text: string) => (
    <tr className="border-b border-rule">
      <th scope="rowgroup" colSpan={columnCount} className="py-2 text-left font-normal font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">
        <span className={STICKY_HEADING}>{text}</span>
      </th>
    </tr>
  );
  const renderRow = (r: ProviderResult, i: number) => (
    <Row
      key={r.slug}
      r={r}
      i={i}
      notRanked={i < 0 ? successFloorReason(r) : null}
      unit={unit}
      value={pickValueOrNull(r)}
      fieldValue={fieldMeanRaw}
      maxValue={maxValue}
      panelActive={panelActive}
      singleValueColumn={singleValueColumn}
      hasSecondary={!!secondary}
      hasSlots={hasSlots}
      dense={dense}
      showRel={showRel}
      customCells={customCols?.map((c) => ({
        v: colValueW(r, c),
        unit: colUnit(c),
      }))}
      series={
        activePanel
          ? (activePanel.seriesByProvider?.[r.slug] ?? [])
          : (extras.series24h[r.slug] ?? [])
      }
      sparkMin={sparkMin}
      sparkMax={sparkMax}
      color={colors.get(r.slug) ?? "var(--color-ink-soft)"}
      benchmark={benchmark}
      embedChain={embedChain}
      embedRegion={embedRegion}
      embedKind={embedKind}
    />
  );

  return (
    <div
      className="overflow-x-auto -mx-4 sm:mx-0 px-4 sm:px-0"
    >
      {hasWindows && (
        <div className="mb-3 flex flex-wrap items-center gap-1">
          <span className="mr-2 label-mono-xs">
            Timeframe
          </span>
          {(["24h", "7d", "30d"] as const).map((w) => (
            <button
              key={w}
              type="button"
              title={w === "24h" && baseWindowLabel !== "24h" ? baseWindowLabel : undefined}
              onClick={() => setWindowKey(w)}
              className={[
                "rounded px-2.5 py-1 text-[11px] font-sans tabular uppercase tracking-[0.1em] font-medium transition-colors",
                windowKey === w
                  ? "bg-ink text-paper"
                  : "text-ink-muted hover:text-ink hover:bg-paper-soft",
              ].join(" ")}
            >
              {w === "24h" && baseWindowLabel !== "24h" ? baseWindowLabel : w}
            </button>
          ))}
        </div>
      )}
      <table
        className="ledger w-full min-w-full sm:min-w-[480px] md:min-w-0 border-collapse"
        aria-label={`${benchmark.title} benchmark ledger`}
      >
        {/* Screen-reader / crawler caption naming the benchmark. Answer
            engines extract tabular numbers far more reliably when the
            table itself says what it measures. */}
        <caption className="sr-only">
          {benchmark.title} benchmark ledger. {benchmark.metric} per provider,
          live measured data.
        </caption>
        <thead>
          <tr>
            <th
              colSpan={3}
              scope="colgroup"
              className="border-y-2 border-ink py-2 pr-3 text-left"
            >
              Product
            </th>
            <th
              colSpan={
                customCols
                  ? customCols.length + (dense ? 0 : 1)
                  : activePanel || singleValueColumn
                    ? 2
                    : 5
              }
              scope="colgroup"
              className="border-y-2 border-ink py-2 px-3 text-center hidden md:table-cell"
            >
              {customCols
                ? benchmark.metric
                : activePanel
                  ? activePanel.label
                  : singleValueColumn
                    ? benchmark.metric
                    : "Latency aggregates"}
            </th>
            <th
              scope="col"
              className="border-y-2 border-ink py-2 px-3 text-right md:hidden"
            >
              {customCols ? colLabel(customCols[0]) : activePanel ? "Value" : "p50"}
            </th>
            {showRel && (
              <th
                colSpan={dense ? 1 : 2}
                scope="colgroup"
                className={`border-y-2 border-ink py-2 pl-3 text-right ${dense ? "hidden xl:table-cell" : "hidden md:table-cell"}`}
              >
                Reliability
              </th>
            )}
            <th
              scope="col"
              className={`border-y-2 border-ink py-2 pl-3 text-right ${dense ? "hidden xl:table-cell" : ""}`}
            >
              Trend
            </th>
            {hasSlots && (
              <th
                scope="col"
                className="border-y-2 border-ink py-2 pl-3 text-right hidden md:table-cell"
                title="Slot delta = number of Solana slots between submit and confirmed. Canonical on-chain measurement (~400 ms per slot)."
              >
                Slot delta
              </th>
            )}
            {secondary && (
              <th
                scope="col"
                className="border-y-2 border-ink py-2 pl-3 text-right hidden md:table-cell"
              >
                {secondary}
              </th>
            )}
          </tr>
          <tr>
            <th scope="col" className="py-2 pr-2 text-left w-2">
              <span className="sr-only">Color</span>
            </th>
            <th scope="col" className="py-2 pr-3 text-left w-10">
              №
            </th>
            <SortableHeader
              sortKey="name"
              activeKey={activeSortKey}
              dir={sortDir}
              onClick={handleHeaderClick}
              align="left"
              className="py-2 pr-3"
            >
              Name
            </SortableHeader>
            {customCols ? (
              customCols.map((c, idx) => (
                <SortableHeader
                  key={c.label}
                  sortKey={`col_${idx}` as SortKey}
                  activeKey={activeSortKey}
                  dir={sortDir}
                  onClick={handleHeaderClick}
                  align="right"
                  className={`py-2 ${cellPad} ${idx === 0 ? "" : "hidden md:table-cell"}`}
                >
                  {colLabel(c)}
                </SortableHeader>
              ))
            ) : panelActive || singleValueColumn ? (
              // Panel sort owns the table: a single honest "Value" column
              // instead of p50/p90/p99/Mean headers over dashed-out cells
              // (a USD volume sort labeled "p50" reads as a bug).
              <SortableHeader
                sortKey="value"
                activeKey={activeSortKey}
                dir={sortDir}
                onClick={handleHeaderClick}
                align="right"
                className="py-2 px-3"
              >
                Value
              </SortableHeader>
            ) : (
              <>
                <SortableHeader
                  sortKey="p50"
                  activeKey={activeSortKey}
                  dir={sortDir}
                  onClick={handleHeaderClick}
                  align="right"
                  className="py-2 px-3"
                >
                  p50
                </SortableHeader>
                <SortableHeader
                  sortKey="p90"
                  activeKey={activeSortKey}
                  dir={sortDir}
                  onClick={handleHeaderClick}
                  align="right"
                  className="py-2 px-3 hidden md:table-cell"
                >
                  p90
                </SortableHeader>
                <SortableHeader
                  sortKey="p99"
                  activeKey={activeSortKey}
                  dir={sortDir}
                  onClick={handleHeaderClick}
                  align="right"
                  className="py-2 px-3 hidden md:table-cell"
                >
                  p99
                </SortableHeader>
                <SortableHeader
                  sortKey="mean"
                  activeKey={activeSortKey}
                  dir={sortDir}
                  onClick={handleHeaderClick}
                  align="right"
                  className="py-2 px-3 hidden md:table-cell"
                >
                  Mean
                </SortableHeader>
              </>
            )}
            {!dense && !deltaSortable && (
              <th scope="col" className="py-2 px-3 text-right text-ink-muted hidden md:table-cell">
                Δ field
              </th>
            )}
            {!dense && deltaSortable && (
              <SortableHeader
                sortKey="delta"
                activeKey={activeSortKey}
                dir={sortDir}
                onClick={handleHeaderClick}
                align="right"
                className="py-2 px-3 hidden md:table-cell"
              >
                Δ field
              </SortableHeader>
            )}
            {showRel && (
              <SortableHeader
                sortKey="success"
                activeKey={activeSortKey}
                dir={sortDir}
                onClick={handleHeaderClick}
                align="right"
                className={`py-2 px-3 ${dense ? "hidden xl:table-cell" : "hidden md:table-cell"}`}
              >
                Success
              </SortableHeader>
            )}
            {!dense && showRel && (
              <SortableHeader
                sortKey="errors"
                activeKey={activeSortKey}
                dir={sortDir}
                onClick={handleHeaderClick}
                align="right"
                className="py-2 px-3 hidden md:table-cell"
              >
                <Hint label="Failed probes in the last 24h across all regions: HTTP errors, JSON-RPC error bodies, timeouts and stale responses (block >20 behind the cross-provider tip). Derived from sample size × (1 − success rate).">
                  Errors (24h)
                </Hint>
              </SortableHeader>
            )}
            <th scope="col" className={`py-2 pl-3 text-right ${dense ? "hidden xl:table-cell" : ""}`}>
              24h
            </th>
            {hasSlots && (
              <SortableHeader
                sortKey="slot_p50"
                activeKey={activeSortKey}
                dir={sortDir}
                onClick={handleHeaderClick}
                align="right"
                className="py-2 pl-3 hidden md:table-cell"
              >
                p50 / p99
              </SortableHeader>
            )}
            {secondary && (
              <th scope="col" className="py-2 pl-3 text-right hidden md:table-cell">
                Value
              </th>
            )}
          </tr>
          {/* Purely visual rule between the header block and the rows.
              A td (not th) so assistive tech and crawlers don't read an
              empty header spanning every column. */}
          <tr className="border-b border-ink">
            <td
              colSpan={columnCount}
              className="h-px p-0"
            />
          </tr>
        </thead>
        <tbody>
          {rankedShown.map((r, i) => renderRow(r, i))}
        </tbody>
        {notRankedGroup && (
          <tbody>
            {notRankedShown.length > 0 && groupHeading(notRankedHeading([...notRankedShown, ...provisionalRows]))}
            {notRankedShown.map((r) => renderRow(r, -1))}
            {provisionalRows.map(renderUnranked)}
          </tbody>
        )}
        <tbody>
          {labelledRows.length + unresponsiveRows.length > 0 && groupHeading(declaredHeading([...labelledRows.map((r) => r.unrankedLabel ?? ""), ...(unresponsiveRows.length > 0 ? ["Unresponsive"] : [])]))}
          {/* Unranked rows carry their OWN measured value, not zero. Not
              being ranked is a statement about comparability, not about
              whether the number exists: Nova read 0 on perp-active-markets
              in production while its row held 493, and CoW and Bebop read
              0 on evm-quote-output against 3.17 and 163.75. A row that
              genuinely has nothing to show asks for it with
              `unranked_hides_value`, and the loader has already zeroed its
              ms by the time it reaches here (load.ts:401). */}
          {labelledRows.map(renderUnranked)}
          {unresponsiveRows.map((r) => (
            <Row
              key={r.slug}
              r={r}
              i={-1}
              unit={unit}
              value={0}
              fieldValue={fieldMeanRaw}
              maxValue={maxValue}
              panelActive={panelActive}
              singleValueColumn={singleValueColumn}
              hasSecondary={!!secondary}
              hasSlots={hasSlots}
              dense={dense}
              customCells={customCols?.map((c) => ({
                v: null,
                unit: colUnit(c),
              }))}
              series={[]}
              sparkMin={sparkMin}
              sparkMax={sparkMax}
              color="var(--color-ink-faint)"
              benchmark={benchmark}
              embedChain={embedChain}
              embedRegion={embedRegion}
              embedKind={embedKind}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Row({
  dense = false,
  showRel = true,
  r,
  i,
  notRanked = null,
  unit,
  value,
  fieldValue,
  maxValue,
  panelActive,
  singleValueColumn,
  hasSecondary,
  hasSlots,
  customCells,
  series,
  sparkMin,
  sparkMax,
  color,
  benchmark,
  embedChain,
  embedRegion,
  embedKind,
}: {
  /** false: hide the Success and Errors cells (publication-gate benches). */
  showRel?: boolean;
  r: ProviderResult;
  i: number;
  notRanked?: string | null;
  unit: string;
  value: number | null;
  fieldValue: number;
  maxValue: number;
  panelActive: boolean;
  singleValueColumn: boolean;
  hasSecondary: boolean;
  hasSlots: boolean;
  /** Custom-column mode (benchmark.ledgerColumns): one pre-resolved
   *  {value, unit} per declared column, replacing p50/p90/p99/Mean. */
  customCells?: { v: number | null; unit: string }[];
  /** Ledger with 5+ declared columns: no delta / error columns, tighter
   *  padding, tag and embed button only from xl. */
  dense?: boolean;
  series: (number | null)[];
  sparkMin: number;
  sparkMax: number;
  color: string;
  benchmark: Benchmark;
  embedChain: string | null;
  embedRegion: string | null;
  embedKind: string | null;
}) {
  // Unresponsive: in the cohort, probed, everything fails — unranked row
  // pinned below the field with its success rate and dashed-out latency.
  // Distinct from isOffline ("no data at all this cycle"): the counters
  // still prove the endpoint is being measured, so we show that story.
  const isUnresponsive = !!r.unresponsive;
  // Unranked by design (spec provider.unranked, e.g. "Pre-TGE"): a real
  // cohort member with real panel numbers, just no headline. Not muted:
  // muting reads as "broken", and nothing is broken here.
  const isUnranked = !isUnresponsive && !!r.unrankedLabel;
  const isOffline = !isUnresponsive && !isUnranked && r.availability === "unavailable";
  const isMuted = isOffline || isUnresponsive;
  const delta = deltaFromField(value, fieldValue);
  const deltaPct = (delta ?? 0) * 100;
  const deltaSign = deltaPct > 0 ? "+" : deltaPct < 0 ? "−" : "±";
  const barPct = value == null ? 0 : Math.max(2, (value / maxValue) * 100);

  return (
    <tr className={`border-b border-rule transition-colors hover:bg-paper-soft/50 ${isMuted ? "opacity-65" : ""}`}>
      {/* Color accent. left edge of row */}
      <td
        className="p-0 align-middle"
        style={{ width: 4 }}
      >
        <span
          className="block w-[3px] h-7 rounded-sm"
          style={{ background: isMuted ? "var(--color-ink-faint)" : color }}
          aria-hidden
        />
      </td>
      <td className="py-2.5 pr-3 text-ink-muted text-[12px]">
        {/* Unresponsive rows never take a rank number: best/worst SEO
            copy and badge claims are computed from healthy rows only,
            and a numbered dead row would contradict them. */}
        {notRanked && !isOffline ? (
          <span
            title={`Measured, not ranked: ${notRanked}. The row joins the ranking once its success rate ${joinsWhen(notRanked)}.`}
          >
            <span aria-hidden>—</span>
            <span className="sr-only">{`not ranked: ${notRanked}; joins the ranking once its success rate ${joinsWhen(notRanked)}`}</span>
          </span>
        ) : isUnresponsive || isUnranked || i < 0 ? "—" : String(i + 1).padStart(2, "0")}
      </td>
      {/* itemScope/itemType marks each row as a named entity so Google's
          knowledge graph can link the leaderboard back to that provider.
          For region rows (Solana, Base, …) the schema.org/Place type is
          a better fit than Organization; everything else is a vendor and
          gets Organization. itemProp="name" wraps the visible name. */}
      <td
        className={`py-2.5 pr-3 font-serif text-[14px] min-w-0 ${dense ? "max-w-[190px] 2xl:max-w-none" : ""}`}
        itemScope
        itemType={
          isRegion(r.slug)
            ? "https://schema.org/Place"
            : "https://schema.org/Organization"
        }
      >
        <div className="flex flex-col gap-1 min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <ProviderLogo slug={r.slug} name={r.name} size={20} />
            {rowHref(benchmark, r) === null ? (
              // No document to point at. Hex builder addresses (HL
              // frontends not yet in builders.json) have no
              // /products/<slug> page — the route is blacklisted in
              // providers.ts, so a link would 404. Chain rows whose slug
              // the registry does not know are the same case: /products
              // 404s for three of bench 273's rows today. Render as plain
              // text; the link reappears when the row gets a real
              // document.
              <span
                className="font-semibold truncate min-w-0 min-w-[50px]"
                style={{ color: isMuted ? "var(--color-ink-muted)" : color }}
                itemProp="name"
              >
                {r.name}
              </span>
            ) : (
              <Link
                href={rowHref(benchmark, r) ?? "#"}
                className="font-semibold hover:underline underline-offset-2 truncate min-w-0 min-w-[50px]"
                style={{ color: isMuted ? "var(--color-ink-muted)" : color }}
                itemProp="url"
              >
                <span itemProp="name">{r.name}</span>
              </Link>
            )}
            <FootnoteMark benchmark={benchmark} slug={r.slug} className="-ml-1.5" />
            {benchmark.providerNotes?.[r.slug] && !isMuted && (
              <span className="inline-flex items-center shrink-0 rounded bg-paper-soft px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-ink-muted">
                {benchmark.providerNotes[r.slug]}
              </span>
            )}
            {r.priceReading && !isMuted && (
              <span className="inline-flex items-center shrink-0 rounded border border-amber-500/40 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-amber-700 dark:text-amber-300">
                {r.priceReading}
              </span>
            )}
            {r.tag && !isMuted && (
              <span
                className={`${dense ? "hidden 2xl:inline-block max-w-[160px]" : "hidden sm:inline-block max-w-[140px] md:max-w-[220px]"} truncate font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted`}
              >
                {r.tag}
              </span>
            )}
            {!isMuted && r.archiveDepth && r.archiveDepth.supportedBlocks.length > 0 && (
              <Hint
                label={`Archive support: this provider returns non-pruned eth_getBalance at (head - N) for N in [${r.archiveDepth.supportedBlocks
                  .map((b) => b.toLocaleString("en-US"))
                  .join(", ")}] blocks. Depth set = {300 (Geth default pruned), 7,200 (~24h), 216,000 (~30d), 1,296,000 (~6mo), 5,000,000 (genesis-era full archive)}. Wall-clock windows shorter on sub-second-block chains.`}
              >
                <span
                  className={`inline-flex items-center shrink-0 rounded font-mono text-[9px] uppercase tracking-[0.12em] px-1.5 py-0.5 ${
                    Math.max(...r.archiveDepth.supportedBlocks) >= 1_296_000
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                      : Math.max(...r.archiveDepth.supportedBlocks) >= 7200
                      ? "bg-paper-soft text-ink-muted"
                      : "bg-paper-soft text-ink-faint"
                  }`}
                >
                  {(() => {
                    const m = Math.max(...r.archiveDepth.supportedBlocks);
                    if (m >= 5_000_000) return "5M archive";
                    if (m >= 1_296_000) return "1.3M archive";
                    if (m >= 216_000) return "216k archive";
                    if (m >= 7200) return "7.2k archive";
                    return "pruned";
                  })()}
                </span>
              </Hint>
            )}
            {isOffline && (
              <Hint label="No samples returned this cycle. Provider or its upstream is unavailable. Values reappear once data resumes.">
                <span className="inline-flex items-center gap-1 shrink-0 font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--color-warn,#c08a3c)]" aria-hidden />
                  Currently unavailable
                </span>
              </Hint>
            )}
            {isUnranked && (
              <Hint label={unrankedHint(r.unrankedLabel)}>
                <span className="inline-flex items-center gap-1 shrink-0 font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-ink-faint" aria-hidden />
                  {r.unrankedLabel}
                </span>
              </Hint>
            )}
            {isUnresponsive && (
              <Hint label={showRel ? "No successful probes in the current window. The endpoint is still probed on schedule, but every call fails, so no latency percentile exists. Success rate comes from the call counters, which keep recording through the outage. The row rejoins the ranking as soon as calls succeed again." : "Not published yet: under the bench's publication threshold in the current window (the sample is still filling, or the harness holds the entry for a reason given in its methodology). The row joins the ranking as soon as the threshold is met."}>
                <span className="inline-flex items-center gap-1 shrink-0 font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--color-danger,#b0402e)]" aria-hidden />
                  {showRel ? "Unresponsive" : "Filling"}
                </span>
              </Hint>
            )}
            {!isMuted && r.liveStatus === "down" && (
              <Hint label="The provider's live feed has produced no new events in the last several minutes. The percentiles shown are the last-known values from the 24-hour window and will keep displaying until fresh events resume. Rolling reliability (Success column) barely moves on a short outage, which is why this pill exists.">
                <span className="inline-flex items-center gap-1 shrink-0 font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--color-danger,#b0402e)]" aria-hidden />
                  Feed down
                </span>
              </Hint>
            )}
            {!isMuted && !isUnranked && r.dataConfidence === "low" && (
              <Hint
                label={`Sample count is below half of the expected per provider for this bench${
                  r.sampleHealth != null ? ` (${Math.round(r.sampleHealth * 100)}% of expected)` : ""
                }. ${i < 0 ? "Confidence in this row's figure" : "The ranking still includes this provider; confidence in the headline number"} is lower than for healthy rows.`}
              >
                <span className="inline-flex items-center gap-1 shrink-0 font-sans text-[10px] uppercase tracking-[0.14em] text-ink-muted">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--color-warn,#c08a3c)]" aria-hidden />
                  Low sample
                </span>
              </Hint>
            )}
            {r.type && !isMuted && (
              <span className="hidden md:inline-flex">
                <ProviderTypeBadge type={r.type} />
              </span>
            )}
            {!isMuted && !(i < 0 && !isUnranked) && !isRegion(r.slug) && (
              <span className={`ml-auto pl-2 shrink-0 ${dense ? "hidden 2xl:inline-flex" : ""}`}>
                <EmbedBadgeButton
                  benchSlug={benchmark.slug}
                  benchTitle={benchmark.title}
                  providerSlug={r.slug}
                  providerName={r.name}
                  chain={embedChain}
                  region={embedRegion}
                  kind={embedKind}
                  tier={embedTierOf(benchmark, r)}
                />
              </span>
            )}
          </span>
          {/* Per-chain coverage chips on their own row — chain-restricted
              providers like GMGN (Solana-only) are flagged so the unfiltered
              ranking can't be misread as a global #1. Indented to align
              with the name (logo width + gap = 20 + 8 = 28 px). Renders
              nothing when the bench has no per-chain leader data. */}
          {!isMuted && (
            <span className="hidden md:flex flex-wrap items-center gap-1 pl-7">
              <ChainCoverageChip
                providerSlug={r.slug}
                benchmark={benchmark}
                size="xs"
              />
            </span>
          )}
        </div>
      </td>
      {isOffline ? (
        <td
          colSpan={
            (customCells ? customCells.length + (dense ? 2 : 4) - (showRel ? 0 : 1) : 8) +
            (hasSlots ? 1 : 0) +
            (hasSecondary ? 1 : 0)
          }
          className="py-2.5 px-3 text-right text-ink-faint italic text-[12px]"
        >
          Awaiting next successful scrape
        </td>
      ) : isUnresponsive ? (
        // Latency cells dash out (no successful probe = no latency to
        // report) but the Success column stays populated: the reliability
        // number IS the finding for a dead endpoint.
        <>
          <td className="py-2.5 px-3 text-right text-ink-faint whitespace-nowrap">
            —
          </td>
          {customCells ? (
            customCells.slice(1).map((_, idx) => (
              <td
                key={idx}
                className={`py-2.5 ${dense ? "px-2" : "px-3"} text-right text-ink-faint whitespace-nowrap hidden md:table-cell`}
              >
                —
              </td>
            ))
          ) : panelActive || singleValueColumn ? null : (
            <>
              <td className="py-2.5 px-3 text-right text-ink-faint whitespace-nowrap hidden md:table-cell">
                —
              </td>
              <td className="py-2.5 px-3 text-right text-ink-faint whitespace-nowrap hidden md:table-cell">
                —
              </td>
              <td className="py-2.5 px-3 text-right text-ink-faint whitespace-nowrap hidden md:table-cell">
                —
              </td>
            </>
          )}
          {!dense && (
            <td className="py-2.5 px-3 text-right text-ink-faint whitespace-nowrap hidden md:table-cell">
              —
            </td>
          )}
          {showRel && (
            <td
              className={`py-2.5 px-3 text-right text-ink-soft whitespace-nowrap ${dense ? "hidden xl:table-cell" : "hidden md:table-cell"}`}
              title={successTooltip(r)}
            >
              {fmtSuccess(r)}
            </td>
          )}
          {!dense && showRel && (
            <td className="py-2.5 px-3 text-right text-ink-faint tabular-nums whitespace-nowrap hidden md:table-cell">
              {errorCount(r)?.toLocaleString("en-US") ?? "—"}
            </td>
          )}
          <td className={`py-2.5 pl-3 text-right text-ink-faint ${dense ? "hidden xl:table-cell" : ""}`}>—</td>
          {hasSlots && (
            <td className="py-2.5 pl-3 text-right text-ink-faint hidden md:table-cell">
              -
            </td>
          )}
          {hasSecondary && (
            <td className="py-2.5 pl-3 text-right text-ink-faint hidden md:table-cell">
              -
            </td>
          )}
        </>
      ) : (
        <>
          {/* Headline column with inline data bar */}
          <td className={`py-2.5 ${dense ? "px-2 text-[13px]" : "px-3"} text-right whitespace-nowrap`}>
            <span className="inline-flex items-center gap-2 justify-end">
              <span
                className="hidden sm:inline-block h-1.5 rounded-sm"
                style={{
                  width: `${barPct * 0.45}px`,
                  background: `${color}26`, // 15% alpha
                  borderLeft: `2px solid ${color}`,
                }}
                aria-hidden
              />
              <span className="text-ink whitespace-nowrap">
                {customCells
                  ? customCells[0].v != null
                    ? fmtUnit(customCells[0].v, customCells[0].unit)
                    : "-"
                  : value == null
                    ? "-"
                    : panelActive
                      ? fmtUnit(value, unit)
                      : fmtHeadline(value, { ...benchmark, unit }, r.slug)}
              </span>
            </span>
          </td>
          {customCells ? (
            customCells.slice(1).map((c, idx) => (
              <td
                key={idx}
                className={`py-2.5 ${dense ? "px-2 text-[13px]" : "px-3"} text-right text-ink-soft whitespace-nowrap hidden md:table-cell`}
              >
                {c.v != null ? fmtUnit(c.v, c.unit) : "-"}
              </td>
            ))
          ) : panelActive || singleValueColumn ? null : (
            <>
              <td className="py-2.5 px-3 text-right text-ink-soft whitespace-nowrap hidden md:table-cell">
                {fmtUnit(r.ms.p90, unit)}
              </td>
              <td className="py-2.5 px-3 text-right text-ink-soft whitespace-nowrap hidden md:table-cell">
                {fmtUnit(r.ms.p99, unit)}
              </td>
              <td className="py-2.5 px-3 text-right text-ink-soft whitespace-nowrap hidden md:table-cell">
                {fmtUnit(r.ms.mean, unit)}
              </td>
            </>
          )}
          {!dense && (
            <td className="py-2.5 px-3 text-right text-ink-muted whitespace-nowrap hidden md:table-cell">
              {isUnranked ? "—" : delta != null ? `${deltaSign}${Math.abs(deltaPct).toFixed(0)}%` : "-"}
            </td>
          )}
          {showRel && (
            <td
              className={`py-2.5 px-3 text-right text-ink-soft whitespace-nowrap ${dense ? "hidden xl:table-cell" : "hidden md:table-cell"}`}
              title={isUnranked ? undefined : successTooltip(r)}
            >
              {isUnranked ? "—" : fmtSuccess(r)}
            </td>
          )}
          {!dense && showRel && (
            <td className="py-2.5 px-3 text-right text-ink-faint tabular-nums whitespace-nowrap hidden md:table-cell">
              {isUnranked ? "—" : (errorCount(r)?.toLocaleString("en-US") ?? "—")}
            </td>
          )}
          <td className={`py-2.5 pl-3 text-right ${dense ? "hidden xl:table-cell" : ""}`}>
            <span className="inline-flex items-center justify-end">
              <Sparkline
                values={series}
                color={color}
                globalMin={sparkMin}
                globalMax={sparkMax}
              />
            </span>
          </td>
          {hasSlots && (
            <td
              className="py-2.5 pl-3 text-right text-ink-soft whitespace-nowrap font-mono text-[12px] hidden md:table-cell"
              title="p50 / p99 slot delta: canonical Solana on-chain measurement"
            >
              {r.slots
                ? `${r.slots.p50.toFixed(0)} / ${r.slots.p99.toFixed(0)}`
                : "-"}
            </td>
          )}
          {hasSecondary && (
            <td className="py-2.5 pl-3 text-right text-ink-soft hidden md:table-cell">
              {r.secondary?.value ?? "-"}
            </td>
          )}
        </>
      )}
    </tr>
  );
}

/**
 * Sortable column header. Renders a button-styled `<th>` that toggles
 * the table's sort key on click and shows an up/down chevron next to
 * the label when this header is the active sort. Hover lifts the label
 * from ink-muted to ink to telegraph that it's clickable; the chevron
 * itself stays ink-muted so it reads as a marker, not as emphasis.
 *
 * The button is the inner element (not the `<th>` itself) so the
 * existing `<th>` className keeps controlling layout / responsive
 * visibility, and the click target is a real focusable button.
 */
function SortableHeader({
  sortKey,
  activeKey,
  dir,
  onClick,
  align,
  className,
  children,
}: {
  sortKey: SortKey;
  activeKey: SortKey | null;
  dir: SortDir;
  onClick: (k: SortKey) => void;
  align: "left" | "right";
  className?: string;
  children: React.ReactNode;
}) {
  const isActive = activeKey === sortKey;
  const alignClass = align === "right" ? "text-right" : "text-left";
  const justifyClass = align === "right" ? "justify-end" : "justify-start";
  return (
    <th
      scope="col"
      className={[alignClass, className].filter(Boolean).join(" ")}
      aria-sort={
        isActive ? (dir === "asc" ? "ascending" : "descending") : "none"
      }
    >
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={[
          "group inline-flex items-center gap-1 cursor-pointer transition-colors",
          justifyClass,
          isActive ? "text-ink" : "text-ink-muted hover:text-ink",
        ].join(" ")}
      >
        <span>{children}</span>
        {isActive ? (
          dir === "asc" ? (
            <ChevronUp
              size={12}
              strokeWidth={2.5}
              className="text-ink-muted"
              aria-hidden
            />
          ) : (
            <ChevronDown
              size={12}
              strokeWidth={2.5}
              className="text-ink-muted"
              aria-hidden
            />
          )
        ) : null}
      </button>
    </th>
  );
}

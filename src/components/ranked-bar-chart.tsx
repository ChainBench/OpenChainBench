"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import type { Benchmark } from "@/types/benchmark";
import { FootnoteMark } from "@/components/provider-footnotes";
import { fmtHeadline, fmtUnit } from "@/lib/format";
import { buildProviderColors } from "@/lib/series-colors";
import { MIN_DISPLAY_SUCCESS_PCT } from "@/lib/provider-filters";
import { isNegativeField } from "@/lib/views";
import { notRankedHeading, notRankedReason, rankedSlugs } from "@/lib/citation";
import { NotRankedDivider } from "@/components/not-ranked-divider";
import { useChartExclusion } from "@/hooks/use-chart-exclusion";
import { useTopN } from "@/hooks/use-top-n";
import { LiveDot } from "@/components/live-dot";
import { ProviderLogo } from "@/components/provider-logo";
import { TopNSelector } from "@/components/top-n-selector";
import { ChartExportButton } from "@/components/chart-export-button";
import { ChartWatermarkHtml } from "@/components/chart-watermark";

type Props = {
  benchmark: Benchmark;
  /** Optional controlled exclusion set. When provided, this chart
   *  defers exclusion state to the parent so multiple views (ranked
   *  bar, distribution, donut, timeseries) can share which providers
   *  the reader has hidden. */
  excluded?: Set<string>;
  onToggleExclude?: (slug: string) => void;
  onResetExcluded?: () => void;
  /** Optional slot rendered in the chart's header row, right-aligned.
   *  BenchmarkBody passes the <ViewSwitcher> here. */
  headerActions?: import("react").ReactNode;
  topNControl?: { topN: number | null; setTopN: (n: number | null) => void };
  disableTopN?: boolean;
  /** Which statistic the bars actually show. The footer used to say "p50"
   *  for every view, including the metric panels, which publish whatever
   *  their own metric selects. Bench 268's Settlement time panel reads
   *  stat="mean" BY DESIGN, because block timestamps are whole seconds and a
   *  median there can only land on 0, 1 or 2 s and cannot separate two
   *  routes. The panel's description says to read the mean, and the footer
   *  underneath it said p50. */
  statLabel?: string;
  /** Sentence rendered instead of an empty bar list. The caller knows WHY a
   *  filter has no rows; the chart only knows that it has none. */
  emptyNote?: string;
  rankedFrom?: Benchmark;
};

export function RankedBarChart({
  benchmark,
  excluded: controlledExcluded,
  onToggleExclude,
  onResetExcluded,
  topNControl,
  disableTopN,
  headerActions,
  statLabel = "p50",
  emptyNote,
  rankedFrom,
}: Props) {
  const { excluded, toggle, reset } = useChartExclusion(
    controlledExcluded,
    onToggleExclude,
    onResetExcluded,
  );

  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  // Wraps the whole figure so ChartExportButton can rasterise header +
  // rows + watermark together.
  const figureRef = useRef<HTMLElement | null>(null);

  const colors = useMemo(
    () => buildProviderColors(benchmark.results),
    [benchmark.results]
  );

  // Unscored providers (availability=unavailable AND no p50) are dropped
  // up front: they're SEO-relevant for /products page coverage but they
  // are pure visual noise on a "ranked by performance" view. The
  // ledger below mirrors the same filter so the two surfaces tell the
  // same story.
  const rankedSet = useMemo(
    () => rankedSlugs(rankedFrom ?? benchmark),
    [rankedFrom, benchmark],
  );
  const allRows = useMemo(() => {
    // See ledger-table for the rationale on this filter — same intent
    // here: drop rows whose headline metric is zero so the ranked-bar
    // surface doesn't open with a long stack of empty bars that tie at
    // the bottom (or, when lower-is-better, falsely lead the ranking).
    const negative = isNegativeField(benchmark.results);
    const scored = benchmark.results.filter(
      (r) => (negative ? r.ms.p50 < 0 : r.ms.p50 > 0 || r.ms.p90 > 0 || r.ms.p99 > 0 || (r.ms.mean ?? 0) > 0) &&
        (r.successRate ?? 100) >= MIN_DISPLAY_SUCCESS_PCT &&
        // Unranked rows are excluded from the RANKING, which is what this
        // surface is. The ledger below keeps them, in its labelled block,
        // with their value: not being ranked is a statement about
        // comparability, not a reason to hide the number.
        //
        // This chart sits above the ledger and is the first thing read, so
        // ranking them here defeated the flag entirely: a row the table
        // below marked unranked came out "#5" in the bars above it.
        // distribution-chart and public-endpoints-section already filter
        // the same way.
        !r.unrankedLabel
    );
    const sorted = scored.sort((a, b) =>
      Number(rankedSet.has(b.slug)) - Number(rankedSet.has(a.slug)) ||
      (benchmark.higherIsBetter ? b.ms.p50 - a.ms.p50 : a.ms.p50 - b.ms.p50)
    );
    return sorted.map((r) => ({
      slug: r.slug,
      name: r.name,
      tag: r.tag,
      value: r.ms.p50,
      color: colors.get(r.slug) ?? "var(--color-ink-soft)",
      formula: r.formula,
      query: r.query,
    }));
  }, [benchmark, colors, rankedSet]);

  // Top-N selector — sized off the providers that actually scored on
  // the headline metric (`allRows`), via the shared `useTopN` hook so
  // every chart view (ranked bar, time series, distribution, donut)
  // agrees on the option set and the empty-toolbar rule.
  const { topN, setTopN, topNOptions } = useTopN(allRows.length, { external: topNControl, disabled: disableTopN });
  const rows = useMemo(() => {
    if (topN == null) return allRows;
    return allRows.slice(0, topN);
  }, [allRows, topN]);

  // The bar scale recomputes from visible rows only - excluding the
  // tail outliers gives the remaining bars more room to breathe.
  const magnitude = isNegativeField(benchmark.results) ? (v: number) => -v : (v: number) => v;
  const visibleValues = rows
    .filter((r) => !excluded.has(r.slug))
    .map((r) => magnitude(r.value));
  const maxV = Math.max(...visibleValues, 1);
  const minV = Math.min(...visibleValues.filter((v) => v > 0), maxV);

  // Use log scale when dynamic range > 50x - typical for finality where
  // sub-second chains coexist with 30-min ones. Linear scale crushes
  // everything below the slowest chain into invisible slivers. Min-clamp
  // is a tiny epsilon (not 1) so sub-1 ranges — typical for second-scale
  // latency benches — get detected as wide-dynamic-range correctly and
  // sub-1 values don't all collapse to 0 width on the log axis.
  const EPS = 1e-6;
  const useLog = maxV / Math.max(minV, EPS) > 50;

  const project = (value: number) => {
    const v = magnitude(value);
    if (!useLog) return Math.max(0, v) / maxV;
    if (v <= 0) return 0;
    const lo = Math.log10(Math.max(minV / 2, EPS));
    const hi = Math.log10(maxV);
    return Math.max(0, (Math.log10(v) - lo) / (hi - lo));
  };

  const firstNotRanked = rows.find((r) => !rankedSet.has(r.slug))?.slug;
  const notRankedRows = benchmark.results.filter((r) => !rankedSet.has(r.slug) && rows.some((x) => x.slug === r.slug));
  const reasonBySlug = new Map(notRankedRows.map((r) => [r.slug, notRankedReason(r)]));
  const excludedCount = excluded.size;
  // Visible-row ranking - excluded rows lose their #N badge so the
  // remaining list reads as a clean leaderboard. Precomputed so the JSX
  // map stays mutation-free.
  const rankBySlug = new Map<string, number>();
  let visibleRank = 0;
  for (const r of rows) {
    if (!excluded.has(r.slug) && rankedSet.has(r.slug)) {
      visibleRank += 1;
      rankBySlug.set(r.slug, visibleRank);
    }
  }

  return (
    <figure className="relative my-2" ref={figureRef}>
      <div
        data-chart-export-omit="true"
        className="mb-3 flex flex-wrap items-center justify-between gap-3 min-h-7"
      >
        <p className="inline-flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.18em] text-ink-muted">
          <LiveDot />
          <span>{benchmark.metric} · last 24 hours</span>
        </p>
        <div className="flex items-center gap-2">
          <ChartExportButton
            targetRef={figureRef}
            filename={`openchainbench-${benchmark.slug}-ranking`}
          />
          {excludedCount > 0 && (
            <button
              type="button"
              onClick={reset}
              className="text-[10px] font-sans font-medium uppercase tracking-[0.16em] text-ink-muted hover:text-ink lnk"
            >
              Reset · {excludedCount} excluded
            </button>
          )}
          {headerActions}
        </div>
      </div>
      <div
        data-chart-export-omit="true"
        className="mb-4 flex flex-wrap items-center justify-end gap-1"
      >
        <TopNSelector value={topN} options={topNOptions} onChange={setTopN} />
      </div>
      {rows.length === 0 ? (
        // A blank chart with no sentence is the worst of the states a panel
        // can be in, because it is indistinguishable from a broken one. Bench
        // 268's Settlement time on the Solana tab rendered an empty box: there
        // is no Solana settlement series and there never will be, since the
        // figure is destination block time minus origin block time on a
        // BRIDGED trade and Solana is the origin side. Correct output, read as
        // a bug, and reported as one.
        <p className="py-10 text-center text-[12px] text-ink-faint">
          {emptyNote ?? "Nothing to show for this filter."}
        </p>
      ) : null}
      <ul className="space-y-2">
        {rows.map((r) => {
          const isOff = excluded.has(r.slug);
          const w = isOff ? 0 : project(r.value);
          const hasFormula = Boolean(r.formula);
          const isHovered = hoveredSlug === r.slug;
          const rank = rankBySlug.get(r.slug) ?? null;
          return (
            <Fragment key={r.slug}>
              {r.slug === firstNotRanked && (
                <NotRankedDivider text={notRankedHeading(notRankedRows)} className="pt-2" />
              )}
              <li
                key={r.slug}
                onClick={() => toggle(r.slug)}
                onMouseEnter={() => setHoveredSlug(r.slug)}
                onMouseLeave={() => setHoveredSlug(null)}
                onFocus={() => setHoveredSlug(r.slug)}
                onBlur={() => setHoveredSlug(null)}
                role="button"
                tabIndex={0}
                aria-pressed={isOff}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggle(r.slug);
                  }
                }}
                className={`relative grid grid-cols-[2rem_minmax(5rem,8rem)_1fr_auto] sm:grid-cols-[2.5rem_minmax(7rem,11rem)_1fr_auto] items-center gap-3 sm:gap-4 cursor-pointer rounded-sm transition-colors hover:bg-paper-soft/40 ${
                  isHovered ? "z-40" : ""
                } ${isOff ? "opacity-40" : ""}`}
              >
                <span className="font-sans tabular text-[11px] text-ink-faint text-right">
                  {rank !== null ? `#${rank}` : rankedSet.has(r.slug) ? "-" : (
                    <>
                      <span aria-hidden>—</span>
                      <span className="sr-only">{`not ranked: ${reasonBySlug.get(r.slug)}`}</span>
                    </>
                  )}
                </span>
                <span
                  className={`inline-flex items-center gap-2 text-[13px] min-w-0 ${
                    isOff ? "text-ink-faint line-through decoration-1" : "text-ink"
                  }`}
                >
                  <ProviderLogo slug={r.slug} name={r.name} size={18} />
                  <span className="truncate">{r.name}</span>
                  <FootnoteMark
                    benchmark={benchmark}
                    slug={r.slug}
                    className="-ml-1.5"
                  />
                </span>
                <div className="relative h-7 bg-paper-soft/60 rounded-sm overflow-hidden">
                  <div
                    className="h-full rounded-sm transition-[width,opacity] duration-300"
                    style={{
                      width: `${Math.max(w * 100, isOff ? 0 : 0.6)}%`,
                      background: r.color,
                      opacity: isOff ? 0 : 0.85,
                    }}
                  />
                </div>
                <span
                  className={`font-sans tabular text-[12px] tabular-nums whitespace-nowrap ${
                    isOff ? "text-ink-faint" : "text-ink-soft"
                  }`}
                >
                  {statLabel === "p50" ? fmtHeadline(r.value, benchmark, r.slug) : fmtUnit(r.value, benchmark.unit)}
                </span>
                {hasFormula && isHovered && (
                  <div
                    role="tooltip"
                    className="pointer-events-none absolute left-[calc(2.5rem+0.75rem)] top-full z-50 mt-1 w-[min(28rem,90vw)] rounded-md border border-rule bg-paper px-3 py-2 shadow-xl"
                  >
                    <p className="text-xs leading-snug text-ink-soft">
                      <span
                        className="font-medium"
                        style={{ color: r.color }}
                      >
                        {r.name}:
                      </span>{" "}
                      {r.formula}
                    </p>
                  </div>
                )}
              </li>
            </Fragment>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] font-sans font-medium uppercase tracking-[0.12em] text-ink-faint">
        {useLog ? "Log scale · " : ""}{statLabel} · last 24 h · click rows to exclude
      </p>
      <ChartWatermarkHtml />
    </figure>
  );
}

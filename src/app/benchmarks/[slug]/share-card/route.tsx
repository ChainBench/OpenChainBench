import { getBenchmark } from "@/data/benchmarks";
import { matchesChainSlug } from "@/lib/chain-aliases";
import { feesFilter } from "@/lib/fees-filter";
import { ogResponse } from "@/lib/og-response";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { resolvePanelView } from "@/lib/panel-view";
import { figureKind } from "@/lib/share-card/board";
import { compareCard } from "@/lib/share-card/compare";
import { cardFonts } from "@/lib/share-card/fonts";
import type { CardInput } from "@/lib/share-card/frame";
import { headlineCard } from "@/lib/share-card/headline";
import { leaderboardCard } from "@/lib/share-card/leaderboard";
import { rankingCard } from "@/lib/share-card/ranking";
import { snapshotCard } from "@/lib/share-card/snapshot";
import {
  ALL_VALUE,
  CARD_DIMENSIONS,
  openedByPage,
  sliceLabels,
  type CardFilters,
} from "@/lib/share-card/scope";
import { THEMES, cardLook, cardSize } from "@/lib/share-card/theme";
import { SLUG_RE } from "@/lib/slug";
import { scopeFromParams, venueScopeLabel } from "@/lib/venue-type-filter";
import type { Benchmark, MetricPanel } from "@/types/benchmark";

export const runtime = "nodejs";

// Successful renders are keyed by the full URL (template, dims, theme,
// providers) and the data behind them refreshes every 5 min, so the CDN
// can hold each variant for an hour. Without this header every preview
// in the share modal was a fresh satori render (~66 KB, ~1 s of CPU).
const CARD_HEADERS = {
  "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

// Validate every declared dimension (chain / region / venue / kind)
// against the spec's option list before passing to the loader. The
// share-section UI mirrors the whole live filter set into the URL, so
// the export must apply every filter the reader currently has active
// on the dashboard, not just chain. Pre-fix (until 2026-07-27), only
// chain was read; a user on `?region=us-east` or `?venue=polymarket`
// got a cross-region / cross-venue aggregate PNG that did not match
// what they were staring at.
//
// `all` is the synthetic "no filter" sentinel per dimension - matches
// the bench detail page. Do not pass it to the loader or the Prom
// label selector matches nothing and every value reads 0.
function chosenFilters(
  params: URLSearchParams,
  dimensions: Benchmark["dimensions"],
): CardFilters {
  return Object.fromEntries(
    CARD_DIMENSIONS.flatMap((dim) => {
      const param = params.get(dim);
      if (!param || param === ALL_VALUE) return [];
      const match = dimensions?.[dim]?.find(({ value }) =>
        dim === "chain" ? matchesChainSlug(value, param) : value === param,
      );
      return match ? [[dim, match.value]] : [];
    }),
  );
}

async function loadScope(
  aggregate: Benchmark,
  params: URLSearchParams,
): Promise<{
  benchmark: Benchmark;
  filters: CardFilters;
  feesRemoved: boolean;
}> {
  const filters = chosenFilters(params, aggregate.dimensions);
  const fees = feesFilter(params.get("fees"), aggregate) ?? {};
  const withoutFees = fees.fees
    ? await getBenchmark(aggregate.slug, { ...filters, ...fees })
    : undefined;
  if (withoutFees) {
    return { benchmark: withoutFees, filters, feesRemoved: true };
  }
  const filtered =
    Object.keys(filters).length > 0
      ? await getBenchmark(aggregate.slug, filters)
      : undefined;
  return filtered
    ? { benchmark: filtered, filters, feesRemoved: false }
    : { benchmark: aggregate, filters: {}, feesRemoved: false };
}

function isOpeningView(aggregate: Benchmark, filters: CardFilters): boolean {
  return (["kind", "bucket"] as const).every(
    (dim) =>
      !filters[dim] || filters[dim] === openedByPage(aggregate, dim)?.value,
  );
}

function activePanel(
  { metricPanels = [] }: Benchmark,
  view: string | null,
): MetricPanel | null {
  const id = resolvePanelView(view, metricPanels);
  return metricPanels.find((panel) => panel.id === id) ?? null;
}

// Metric-panel override. Perp-fees and any bench declaring
// `metric_panels` in its YAML expose per-provider companion scalars
// (e.g. ALL-IN AT $1K / $100K / $1M for perp-fees). The reader picks
// one via the on-page ViewSwitcher; the URL carries the choice as
// ?view=<panelId>. Without this transformation the exported PNG
// always rendered the spec's main metric even though the reader was
// clearly staring at a panel — the mismatch was the reported bug.
//
// Mirrors the panelViewBenchmark logic in benchmark-body.tsx: swap
// metric label + unit, remap results[i].ms.p50 to the panel's scalar,
// drop providers with no value for this panel, and (for the snapshot
// template) swap extras.series24h to the panel's per-provider series
// so the 24h chart line follows the panel too.
function panelBenchmark(b: Benchmark, panel: MetricPanel): Benchmark {
  return {
    ...b,
    metric: panel.label,
    unit: panel.unit ?? b.unit,
    higherIsBetter: panel.higherIsBetter,
    ledgerColumns: [],
    zeroIsAValue: false,
    results: b.results
      .filter((r) => Number.isFinite(panel.values[r.slug]))
      .map((r) => ({ ...r, ms: { ...r.ms, p50: panel.values[r.slug] } })),
    extras: { ...b.extras, series24h: panel.seriesByProvider ?? {} },
  };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  // Rate-limit per IP - share-card renders 5 templates and runs full
  // benchmark loaders, each render is 50-200ms CPU. Without this an
  // attacker hitting random query-string variants would burn function
  // CPU even for unknown slugs.
  const rl = rateLimit(clientKey(request, "share-card"), 60, 60, request);
  if (!rl.ok) return tooManyRequests(rl.retryAfterSec);

  const { slug } = await params;
  if (!SLUG_RE.test(slug)) {
    return new Response("bad_slug", {
      status: 400,
      headers: { "cache-control": "public, s-maxage=3600" },
    });
  }
  const url = new URL(request.url);
  // Theme switch - defaults to light. The share-section UI reads the
  // current `<html class="dark">` state and appends `?theme=dark` so the
  // exported PNG matches what the user is looking at.
  const theme = url.searchParams.get("theme") === "dark" ? THEMES.dark : THEMES.light;
  const size = cardSize(url.searchParams.get("size"));

  // Validate `?chain=` against the spec-declared dimension before passing
  // it to the loader - same pattern as the bench detail page.
  const aggregate = await getBenchmark(slug);
  if (!aggregate || aggregate.editorialStatus !== "live") {
    return new Response("Not found", {
      status: 404,
      headers: { "cache-control": "public, s-maxage=60" },
    });
  }
  const { benchmark: scoped, filters, feesRemoved } = await loadScope(
    aggregate,
    url.searchParams,
  );
  const { view: venueView, bench } = scopeFromParams(scoped, url.searchParams);
  const panel = activePanel(bench, url.searchParams.get("view"));
  const benchmark = panel ? panelBenchmark(bench, panel) : bench;
  const scope = [
    ...sliceLabels(bench, filters, panel),
    ...(feesRemoved ? ["Fees removed"] : []),
    ...(venueView === "all" ? [] : [venueScopeLabel(venueView)]),
  ].join(" · ");

  const rawTemplate = url.searchParams.get("template");
  const template: "ranking" | "snapshot" | "headline" | "compare" | "leaderboard" =
    rawTemplate === "snapshot" ||
    rawTemplate === "headline" ||
    rawTemplate === "compare" ||
    rawTemplate === "leaderboard"
      ? rawTemplate
      : "ranking";

  // Cap both raw length and result count so a 50KB `?providers=` cannot
  // amplify the in-memory filter pass beyond what a normal share-card
  // request needs. 16 providers is more than any current bench has.
  const providersParam = url.searchParams.get("providers");
  const selected = providersParam
    ? new Set(providersParam.slice(0, 1024).split(",").filter(Boolean).slice(0, 16))
    : null;

  const resultOf = (param: string) => {
    const wanted = url.searchParams.get(param);
    return benchmark.results.find((r) => r.slug === wanted);
  };
  const openingView = isOpeningView(aggregate, filters);
  const input: CardInput = {
    benchmark,
    look: cardLook(theme, size),
    scope,
    metric: panel || openingView ? benchmark.metric : null,
    figureKind: panel ? null : figureKind(benchmark),
    namesLeader: !panel && openingView && !feesRemoved,
  };

  const element = () => {
    switch (template) {
      case "snapshot":
        return snapshotCard(input, selected);
      case "headline":
        return headlineCard(input, resultOf("provider"));
      case "compare":
        return compareCard(input, { a: resultOf("a"), b: resultOf("b") });
      case "leaderboard":
        return leaderboardCard(input);
      case "ranking":
        return rankingCard(input);
    }
  };

  try {
    return ogResponse(element(), { ...size, fonts: cardFonts(), headers: CARD_HEADERS });
  } catch (err) {
    const msg = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
    console.error(`[share-card] ${slug} template=${template} ERROR:`, msg);
    return new Response("render_error", {
      status: 500,
      headers: { "content-type": "text/plain" },
    });
  }
}

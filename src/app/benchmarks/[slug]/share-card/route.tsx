import { getBenchmark } from "@/data/benchmarks";
import { matchesChainSlug } from "@/lib/chain-aliases";
import { feesFilter } from "@/lib/fees-filter";
import { ogResponse } from "@/lib/og-response";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { compareCard } from "@/lib/share-card/compare";
import { cardFonts } from "@/lib/share-card/fonts";
import type { CardInput } from "@/lib/share-card/frame";
import { headlineCard } from "@/lib/share-card/headline";
import { leaderboardCard } from "@/lib/share-card/leaderboard";
import { rankingCard } from "@/lib/share-card/ranking";
import { snapshotCard } from "@/lib/share-card/snapshot";
import { CARD_SIZES, THEMES, cardLook } from "@/lib/share-card/theme";
import { SLUG_RE } from "@/lib/slug";
import { scopeFromParams, venueScopeLabel } from "@/lib/venue-type-filter";

export const runtime = "nodejs";

// Successful renders are keyed by the full URL (template, dims, theme,
// providers) and the data behind them refreshes every 5 min, so the CDN
// can hold each variant for an hour. Without this header every preview
// in the share modal was a fresh satori render (~66 KB, ~1 s of CPU).
const CARD_HEADERS = {
  "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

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
  const size = CARD_SIZES[url.searchParams.get("size") === "1600x900" ? "1600x900" : "1200x630"];

  // Validate `?chain=` against the spec-declared dimension before passing
  // it to the loader - same pattern as the bench detail page.
  const aggregate = await getBenchmark(slug);
  if (!aggregate || aggregate.editorialStatus !== "live") {
    return new Response("Not found", {
      status: 404,
      headers: { "cache-control": "public, s-maxage=60" },
    });
  }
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
  const aggregateDims = aggregate.dimensions ?? {};
  function pickOption(
    dim: "chain" | "region" | "venue" | "kind" | "tier",
    matcher?: (optValue: string, param: string) => boolean,
  ): { value: string; label: string } | null {
    const param = url.searchParams.get(dim);
    if (!param || param === "all") return null;
    const opts = aggregateDims[dim] ?? [];
    const match = matcher
      ? opts.find((o) => matcher(o.value, param))
      : opts.find((o) => o.value === param);
    return match ?? null;
  }
  const chainOption = pickOption("chain", matchesChainSlug);
  const regionOption = pickOption("region");
  const venueOption = pickOption("venue");
  const kindOption = pickOption("kind");
  const tierOption = pickOption("tier");
  const filters: {
    chain?: string;
    region?: string;
    venue?: string;
    kind?: string;
    tier?: string;
  } = {};
  if (chainOption) filters.chain = chainOption.value;
  if (regionOption) filters.region = regionOption.value;
  if (venueOption) filters.venue = venueOption.value;
  if (kindOption) filters.kind = kindOption.value;
  if (tierOption) filters.tier = tierOption.value;
  const fees = feesFilter(url.searchParams.get("fees"), aggregate) ?? {};
  const feesRemovedBenchmark = fees.fees
    ? await getBenchmark(slug, { ...filters, ...fees })
    : undefined;
  const unscoped =
    feesRemovedBenchmark ??
    (Object.keys(filters).length > 0
      ? (await getBenchmark(slug, filters)) ?? aggregate
      : aggregate);
  const { view: venueView, bench: rawBenchmark } = scopeFromParams(
    unscoped,
    url.searchParams,
  );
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
  const viewParam = url.searchParams.get("view");
  const activePanel =
    viewParam && rawBenchmark.metricPanels
      ? rawBenchmark.metricPanels.find((p) => p.id === viewParam) ?? null
      : null;
  const benchmark = activePanel
    ? {
        ...rawBenchmark,
        metric: activePanel.label,
        unit: activePanel.unit ?? rawBenchmark.unit,
        higherIsBetter: activePanel.higherIsBetter,
        ledgerColumns: [],
        zeroIsAValue: false,
        results: rawBenchmark.results
          .filter(
            (r) =>
              activePanel.values[r.slug] != null &&
              Number.isFinite(activePanel.values[r.slug]),
          )
          .map((r) => ({
            ...r,
            ms: { ...r.ms, p50: activePanel.values[r.slug] },
          })),
        extras: {
          ...rawBenchmark.extras,
          series24h: activePanel.seriesByProvider ?? rawBenchmark.extras.series24h,
        },
      }
    : rawBenchmark;
  // Pill label: chain reads cleanest as-is; region / venue / kind get
  // prefixed so a reader glancing at the card understands what slice
  // they are looking at. Concatenated with " · " when multiple filters
  // are active so a Solana + US-East pin renders as "Solana · US-East".
  const labelParts: string[] = [];
  if (chainOption) labelParts.push(chainOption.label);
  if (regionOption) labelParts.push(regionOption.label);
  if (venueOption) labelParts.push(venueOption.label);
  if (kindOption) labelParts.push(kindOption.label);
  if (tierOption) labelParts.push(tierOption.label);
  if (feesRemovedBenchmark) labelParts.push("Fees removed");
  if (venueView !== "all") labelParts.push(venueScopeLabel(venueView));
  const scope = labelParts.length > 0 ? labelParts.join(" · ") : null;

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
  const input: CardInput = {
    benchmark,
    look: cardLook(theme, size),
    scope,
    namesLeader: !activePanel && !kindOption && !feesRemovedBenchmark,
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
    return new Response(`render_error: ${err instanceof Error ? err.message : String(err)}`, {
      status: 500,
      headers: { "content-type": "text/plain" },
    });
  }
}

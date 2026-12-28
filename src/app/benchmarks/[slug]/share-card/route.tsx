import { ogResponse } from "@/lib/og-response";
import { readFileSync } from "node:fs";
import { join, extname } from "node:path";
import { getBenchmark } from "@/data/benchmarks";
import { buildProviderColors } from "@/lib/series-colors";
import { fmtUnit, fmtValue, unitSuffix } from "@/lib/format";
import { logoPath } from "@/lib/logo-manifest";
import { matchesChainSlug } from "@/lib/chain-aliases";
import { feesFilter } from "@/lib/fees-filter";
import { rankedRows } from "@/lib/stats";
import { measuredRows } from "@/lib/citation";
import { chipFill } from "@/lib/logo-chip";
import { chipBackground, chipTextColor, initials } from "@/lib/brand";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import { clientKey, rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { SLUG_RE } from "@/lib/slug";
import { isMedianHeadline } from "@/lib/value-window";
import { scopeFromParams, venueScopeLabel } from "@/lib/venue-type-filter";
import { isNegativeField } from "@/lib/views";

function byP50(b: Benchmark) {
  return b.higherIsBetter
    ? (a: ProviderResult, c: ProviderResult) => c.ms.p50 - a.ms.p50
    : (a: ProviderResult, c: ProviderResult) => a.ms.p50 - c.ms.p50;
}

function sortByP50(b: Benchmark): ProviderResult[] {
  return [...rankedRows(measuredRows(b))].sort(byP50(b));
}

function sortRankedFirst(b: Benchmark): ProviderResult[] {
  const sort = byP50(b);
  return [...measuredRows(b)].sort(
    (a, c) =>
      Number(Boolean(a.unrankedLabel)) - Number(Boolean(c.unrankedLabel)) ||
      sort(a, c),
  );
}

function rankLabel(sorted: ProviderResult[], row: ProviderResult): string {
  const rank = sorted.findIndex((r) => r.slug === row.slug) + 1;
  return rank > 0
    ? `Rank ${String(rank).padStart(2, "0")}`
    : (row.unrankedLabel ?? "Not ranked");
}

/** True when every ranked row reads one instant gauge (p50 = p90 = p99):
 * valuation multiples, market shares, daily totals. */
function isGaugeBench(b: Benchmark): boolean {
  const rows = sortByP50(b);
  return (
    rows.length > 0 &&
    rows.every((r) => r.ms.p99 === r.ms.p50 && r.ms.p90 === r.ms.p50)
  );
}

function readsP50(b: Benchmark): boolean {
  if (isGaugeBench(b)) return false;
  if (!b.ledgerColumns) return isMedianHeadline(b);
  const headline = b.ledgerColumns.find((c) => c.slot === "p50");
  return headline !== undefined && /\b(p50|median)\b/i.test(headline.label);
}

function fieldBest(b: Benchmark): string {
  return b.higherIsBetter ? "field max" : "field min";
}

function longestBarValue(rows: ProviderResult[]): number {
  const values = rows.map((r) => r.ms.p50);
  return (isNegativeField(rows) ? Math.min(...values) : Math.max(...values)) || 1;
}

type Caption = { label: string; value: string };

function p99Caption(b: Benchmark, row: ProviderResult): Caption | null {
  if (isGaugeBench(b)) return null;
  if (!b.ledgerColumns) return { label: "p99", value: fmtUnit(row.ms.p99, b.unit) };
  const column = b.ledgerColumns.find((c) => c.slot === "p99");
  return column
    ? { label: column.label, value: fmtUnit(row.ms.p99, column.unit ?? b.unit) }
    : null;
}

/** Compact label for the share-card bar chart. Long multi-word names
 * (e.g. "BNB Smart Chain", "Avalanche C-Chain") wrap to two lines,
 * which breaks the bottom-aligned bar layout - the wrapped column gets
 * taller and pushes its top-of-bar value above the others. Use a
 * shortened form here. */
function compactProviderName(name: string): string {
  const map: Record<string, string> = {
    "BNB Smart Chain": "BNB",
    "Avalanche C-Chain": "Avalanche",
    "XRP Ledger": "XRP",
    StellarExpert: "Stellar Exp.",
    WalletExplorer: "Wallet Exp.",
  };
  if (map[name]) return map[name];
  // "F (SynFutures)": a one- or two-letter ticker with the project in
  // brackets. The bracket is the readable part; the full string clips
  // to "F (SynFu" in a 12-bar column.
  const ticker = name.match(/^(\S{1,2}) \((.+)\)$/);
  return ticker ? ticker[2] : name;
}

/** Direction-aware comparison label for the Compare card centre cell.
 *  delta = b - a, where a is the leader (rank 1).
 *  - Latency / time benches: a is faster, b is "slower by".
 *  - Cost / fee (pct lower is better): a is cheaper, b is "more expensive by".
 *  - Coverage / count (higher is better): a covers more, b "covers less".
 */
function compareLabel(b: Benchmark, delta: number): string {
  if (delta === 0) return "Tied at";
  // "bp" is the basis-point unit that prints basis points; "bps" is the
  // legacy one that converts to percent. Both are costs.
  const isCost = b.unit === "pct" || b.unit === "bps" || b.unit === "bp";
  const isLatency = b.unit === "ms" || b.unit === "s" || b.unit === "sec";
  if (b.higherIsBetter) {
    return delta >= 0 ? "Covers less by" : "Covers more by";
  }
  if (isCost) {
    return delta >= 0 ? "More expensive by" : "Cheaper by";
  }
  if (isLatency) {
    return delta >= 0 ? "Slower by" : "Faster by";
  }
  return delta >= 0 ? "Higher by" : "Lower by";
}

export const runtime = "nodejs";

const SIZE = { width: 1200, height: 630 };
const PADDING_X = 56;
const CONTENT_WIDTH = SIZE.width - 2 * PADDING_X;
// Successful renders are keyed by the full URL (template, dims, theme,
// providers) and the data behind them refreshes every 5 min, so the CDN
// can hold each variant for an hour. Without this header every preview
// in the share modal was a fresh satori render (~66 KB, ~1 s of CPU).
const CARD_HEADERS = {
  "cache-control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

const LIGHT_PALETTE = {
  PAPER: "#ffffff",
  PAPER_SOFT: "#f8fafc",
  INK: "#0f172a",
  INK_SOFT: "#334155",
  INK_MUTED: "#64748b",
  INK_FAINT: "#94a3b8",
  RULE: "rgba(15, 23, 42, 0.10)",
  GOOD: "#10b981",
};
const DARK_PALETTE = {
  PAPER: "#0a0b0d",
  PAPER_SOFT: "#181a1f",
  INK: "#f8fafc",
  INK_SOFT: "#d6dee8",
  INK_MUTED: "#a3b0c2",
  INK_FAINT: "#8290a3",
  RULE: "rgba(248, 250, 252, 0.10)",
  GOOD: "#34d399",
};

type Palette = typeof LIGHT_PALETTE;

// ─── Cached assets ─────────────────────────────────────────────────────
let _logoDataUrl: string | null = null;
function getLogoDataUrl() {
  if (!_logoDataUrl) {
    const buf = readFileSync(join(process.cwd(), "public", "logo.png"));
    _logoDataUrl = `data:image/png;base64,${buf.toString("base64")}`;
  }
  return _logoDataUrl;
}

// Satori (the renderer @vercel/og uses under the hood) reliably decodes
// PNG / JPEG / SVG only. WebP support is spotty across versions and AVIF
// is unsupported, which crashes the whole ImageResponse render mid-flow
// with an opaque error instead of just skipping the offending <img>.
// Observed on ws-head-latency-base whose two providers (dRPC .webp,
// PublicNode .avif) both fell into the unsupported bucket so all 5
// templates 500'd. Restrict the data-URL path to the safe formats; the
// unsafe ones fall through to the initials chip which is deterministic.
const RASTER_SIGNATURES = [
  { mime: "image/png", bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
  { mime: "image/jpeg", bytes: Buffer.from([0xff, 0xd8, 0xff]) },
];

function logoMime(path: string, file: Buffer): string | null {
  if (extname(path).toLowerCase() === ".svg") return "image/svg+xml";
  const match = RASTER_SIGNATURES.find(({ bytes }) =>
    file.subarray(0, bytes.length).equals(bytes),
  );
  return match?.mime ?? null;
}

const _providerLogoCache = new Map<string, string | null>();
/** Returns a data URL for the registered logo file, or null if missing
 * or in a format Satori cannot decode. Result is cached per slug to
 * avoid hitting the filesystem on every render of the share-card. */
function getProviderLogoDataUrl(slug: string): string | null {
  if (_providerLogoCache.has(slug)) return _providerLogoCache.get(slug) ?? null;
  const rel = logoPath(slug); // e.g. "/logos/ethereum.png"
  if (!rel) {
    _providerLogoCache.set(slug, null);
    return null;
  }
  try {
    const buf = readFileSync(join(process.cwd(), "public", rel));
    const mime = logoMime(rel, buf);
    const url = mime ? `data:${mime};base64,${buf.toString("base64")}` : null;
    _providerLogoCache.set(slug, url);
    return url;
  } catch {
    _providerLogoCache.set(slug, null);
    return null;
  }
}

/** Share-card variant of <ProviderLogo> - server-rendered, embedded as a
 * data URL when a logo file exists, otherwise a brand-colored chip with
 * the provider's initials. */
function CardProviderLogo({
  slug,
  name,
  size,
  palette,
}: {
  slug: string;
  name: string;
  size: number;
  palette: Palette;
}) {
  const { PAPER, INK, INK_SOFT } = palette;
  const dataUrl = getProviderLogoDataUrl(slug);
  if (dataUrl) {
    return (
      <div
        style={{
          display: "flex",
          width: size,
          height: size,
          borderRadius: "50%",
          background: chipFill(slug) ?? PAPER,
          overflow: "hidden",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={dataUrl}
          alt={`${name} logo`}
          width={size}
          height={size}
          style={{ objectFit: "contain" }}
        />
      </div>
    );
  }
  // chipBackground / chipTextColor return CSS variables ("var(--color-ink-soft)",
  // "var(--color-paper)", "var(--color-ink)") for unbranded or dark-brand providers.
  // Satori cannot resolve CSS variables and crashes the whole ImageResponse stream.
  // Resolve to the local hex palette variables instead.
  const rawBg = chipBackground(slug);
  const chipBg = rawBg.startsWith("#") ? rawBg : INK_SOFT;
  const rawFg = chipTextColor(slug);
  const chipFg = rawFg === "var(--color-ink)" ? INK : PAPER;
  return (
    <div
      style={{
        display: "flex",
        width: size,
        height: size,
        borderRadius: "50%",
        background: chipBg,
        color: chipFg,
        alignItems: "center",
        justifyContent: "center",
        fontSize: Math.round(size * 0.42),
        fontWeight: 700,
      }}
    >
      {initials(name)}
    </div>
  );
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const time = d.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return `${date} · ${time} UTC`;
}

// ─── Reusable chrome ───────────────────────────────────────────────────
function Logo({ size = 36, palette }: { size?: number; palette: Palette }) {
  const { INK } = palette;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={getLogoDataUrl()}
        alt="OpenChainBench"
        width={size}
        height={size}
        style={{ objectFit: "contain" }}
      />
      <div
        style={{
          display: "flex",
          fontSize: 18,
          fontWeight: 700,
          color: INK,
          letterSpacing: "-0.005em",
        }}
      >
        OpenChainBench
      </div>
    </div>
  );
}

function LivePill({ palette }: { palette: Palette }) {
  const { GOOD } = palette;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        background: "rgba(61, 109, 61, 0.12)",
        border: `1px solid rgba(61, 109, 61, 0.35)`,
        color: GOOD,
        padding: "4px 12px",
        borderRadius: 999,
        fontSize: 12,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        fontWeight: 700,
      }}
    >
      <div
        style={{
          width: 8,
          height: 8,
          borderRadius: 999,
          background: GOOD,
        }}
      />
      LIVE · 24H
    </div>
  );
}

function CategoryPill({ children, palette }: { children: string; palette: Palette }) {
  const { INK_SOFT, RULE } = palette;
  return (
    <div
      style={{
        display: "flex",
        background: "rgba(24, 22, 20, 0.05)",
        border: `1px solid ${RULE}`,
        color: INK_SOFT,
        padding: "4px 12px",
        borderRadius: 999,
        fontSize: 12,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        fontWeight: 600,
      }}
    >
      {children}
    </div>
  );
}

function CardHeader({
  benchmark,
  showCategory = true,
  chainLabel,
  palette,
}: {
  benchmark: Benchmark;
  showCategory?: boolean;
  chainLabel?: string | null;
  palette: Palette;
}) {
  const { INK_MUTED } = palette;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <Logo palette={palette} />
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <LivePill palette={palette} />
        {showCategory && <CategoryPill palette={palette}>{benchmark.category}</CategoryPill>}
        {chainLabel && <ChainPill palette={palette}>{chainLabel}</ChainPill>}
        <div
          style={{
            display: "flex",
            fontSize: 12,
            color: INK_MUTED,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            fontWeight: 500,
            fontFamily: "monospace",
          }}
        >
          {formatTimestamp(benchmark.lastRunAt)}
        </div>
      </div>
    </div>
  );
}

function ChainPill({ children, palette }: { children: React.ReactNode; palette: Palette }) {
  const { PAPER_SOFT, INK, INK_FAINT, RULE } = palette;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 10px",
        borderRadius: 999,
        background: PAPER_SOFT,
        border: `1px solid ${RULE}`,
        fontSize: 11,
        color: INK,
        letterSpacing: "0.14em",
        textTransform: "uppercase",
        fontWeight: 600,
        fontFamily: "monospace",
      }}
    >
      <span style={{ color: INK_FAINT, fontSize: 10 }}>CHAIN</span>
      {children}
    </div>
  );
}

function CardFooter({
  benchmark,
  rightText,
  palette,
}: {
  benchmark: Benchmark;
  rightText?: string;
  palette: Palette;
}) {
  const { INK, INK_MUTED } = palette;
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        borderTop: `2px solid ${INK}`,
        paddingTop: 14,
        fontSize: 12,
        color: INK,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        fontWeight: 600,
      }}
    >
      <span>
        openchainbench.com · № {benchmark.number} · {benchmark.category}
      </span>
      <span
        style={{
          color: INK_MUTED,
          fontFamily: "monospace",
          letterSpacing: "0.1em",
        }}
      >
        {rightText ??
          `${benchmark.results.length} providers · ${Math.round(
            benchmark.sampleSize
          ).toLocaleString()} samples`}
      </span>
    </div>
  );
}

/** Wraps any inner content with the consistent card chrome. */
function CardShell({
  benchmark,
  accentColor,
  children,
  rightText,
  showCategory = true,
  chainLabel,
  palette,
}: {
  benchmark: Benchmark;
  accentColor?: string;
  children: React.ReactNode;
  rightText?: string;
  showCategory?: boolean;
  chainLabel?: string | null;
  palette: Palette;
}) {
  const { PAPER } = palette;
  return (
    <div
      style={{
        width: SIZE.width,
        height: SIZE.height,
        background: PAPER,
        display: "flex",
        flexDirection: "column",
        fontFamily: "system-ui, -apple-system, sans-serif",
        position: "relative",
      }}
    >
      {accentColor && (
        <div
          style={{
            display: "flex",
            width: "100%",
            height: 8,
            background: accentColor,
          }}
        />
      )}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          padding: `32px ${PADDING_X}px 24px`,
          gap: 18,
        }}
      >
        <CardHeader
          palette={palette}
          benchmark={benchmark}
          showCategory={showCategory}
          chainLabel={chainLabel}
        />
        <div
          style={{
            display: "flex",
            flex: 1,
            flexDirection: "column",
          }}
        >
          {children}
        </div>
        <CardFooter palette={palette} benchmark={benchmark} rightText={rightText} />
      </div>
    </div>
  );
}


// ─── GET ───────────────────────────────────────────────────────────────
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
  const palette = url.searchParams.get("theme") === "dark" ? DARK_PALETTE : LIGHT_PALETTE;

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
  const chainLabel = labelParts.length > 0 ? labelParts.join(" · ") : null;

  const rawTemplate = url.searchParams.get("template");
  const template: "ranking" | "snapshot" | "headline" | "compare" | "leaderboard" =
    rawTemplate === "snapshot" ||
    rawTemplate === "headline" ||
    rawTemplate === "compare" ||
    rawTemplate === "leaderboard"
      ? rawTemplate
      : "ranking";

  // ─── Snapshot: multi-select via ?providers=a,b,c ─────────────────────
  // Cap both raw length and result count so a 50KB `?providers=` cannot
  // amplify the in-memory filter pass beyond what a normal share-card
  // request needs. 16 providers is more than any current bench has.
  const providersParam = url.searchParams.get("providers");
  const providerSlugs = providersParam
    ? providersParam.slice(0, 1024).split(",").filter(Boolean).slice(0, 16)
    : null;
  const filtered =
    providerSlugs && providerSlugs.length > 0
      ? {
          ...benchmark,
          results: benchmark.results.filter((r) =>
            providerSlugs.includes(r.slug)
          ),
        }
      : benchmark;
  const filteredSafe = filtered.results.length > 0 ? filtered : benchmark;

  // ─── Headline: single-pick via ?provider=slug ────────────────────────
  const headlineSlug = url.searchParams.get("provider");
  const headlineProvider =
    benchmark.results.find((r) => r.slug === headlineSlug) ??
    sortByP50(benchmark)[0];

  // ─── Compare: explicit pair via ?a=slug&b=slug ───────────────────────
  const aSlug = url.searchParams.get("a");
  const bSlug = url.searchParams.get("b");
  const sortedByP50 = sortByP50(benchmark);
  const compareA =
    benchmark.results.find((r) => r.slug === aSlug) ?? sortedByP50[0];
  const compareB =
    benchmark.results.find((r) => r.slug === bSlug && r.slug !== compareA?.slug) ??
    sortedByP50.find((r) => r.slug !== compareA?.slug) ??
    sortedByP50[1];

  const colors = buildProviderColors(benchmark.results);

  try {
    switch (template) {
      case "snapshot":
        return await renderSnapshot(filteredSafe, colors, palette, chainLabel);
      case "headline":
        return await renderHeadline(benchmark, colors, palette, headlineProvider, chainLabel);
      case "compare":
        return await renderCompare(benchmark, colors, palette, compareA, compareB, chainLabel);
      case "leaderboard":
        return await renderLeaderboard(benchmark, colors, palette, chainLabel);
      case "ranking":
      default:
        return await renderRanking(benchmark, colors, palette, chainLabel);
    }
  } catch (err) {
    const msg = err instanceof Error ? `${err.message}\n${err.stack}` : String(err);
    console.error(`[share-card] ${slug} template=${template} ERROR:`, msg);
    return new Response(`render_error: ${err instanceof Error ? err.message : String(err)}`, {
      status: 500,
      headers: { "content-type": "text/plain" },
    });
  }
}

function chartTitleSize(title: string, largest: number): number {
  if (title.length > 95) return 36;
  if (title.length > 40) return Math.min(largest, 44);
  return largest;
}

const EM_PER_CHARACTER = 0.55;
const SMALLEST_TEXT = 8;
const CAPTION_LINE_HEIGHT = 1.3;
const NAME_LOGO_GAP = 6;
const NAME_EM_PER_CHARACTER = 0.65;
const LONGEST_FULL_SIZE_NAME = 7;
const LONG_NAME_COLUMN_SHARE = 1.25;
const TALLEST_BAR = 200;

function fittingFontSize(labels: string[], width: number, largest: number): number {
  const longest = Math.max(1, ...labels.map((label) => label.length));
  return Math.min(largest, Math.floor(width / (longest * EM_PER_CHARACTER)));
}

function inTwoLines(label: string): string[] {
  const words = label.split(" ");
  const breaks = words
    .slice(1)
    .map((_, i) => [words.slice(0, i + 1).join(" "), words.slice(i + 1).join(" ")]);
  const longest = (lines: string[]) => Math.max(...lines.map((line) => line.length));
  return breaks.reduce(
    (best, lines) => (longest(lines) < longest(best) ? lines : best),
    [label],
  );
}

function fittingCaptions(
  captions: (Caption | null)[],
  width: number,
  largest: number,
): { size: number; lines: string[][] } {
  const sized = (lines: string[][]) => ({
    size: fittingFontSize(lines.flat(), width, largest),
    lines,
  });
  const oneLine = sized(captions.map((c) => (c ? [`${c.label} ${c.value}`] : [])));
  if (oneLine.size >= SMALLEST_TEXT) return oneLine;
  const twoLines = sized(captions.map((c) => (c ? [c.label, c.value] : [])));
  if (twoLines.size >= SMALLEST_TEXT) return twoLines;
  return sized(captions.map((c) => (c ? [...inTwoLines(c.label), c.value] : [])));
}

// ─── Ranking · vertical bars ───────────────────────────────────────────
async function renderRanking(
  benchmark: Benchmark,
  colors: Map<string, string>,
  palette: Palette,
  chainLabel?: string | null
) {
  const { INK, INK_SOFT, INK_MUTED, INK_FAINT } = palette;
  // Bar chart layout breaks above ~12 bars (1200px / 104 = 11px per bar crashes Satori).
  // Leaderboard template handles large rosters with its MAX_ROWS cap.
  const MAX_BARS = 12;
  const sorted = sortByP50(benchmark).slice(0, MAX_BARS);
  const longestBar = longestBarValue(sorted);
  const count = sorted.length;
  // Scale type sizes down when the bench has many providers, otherwise
  // the long names (StellarExpert, WalletExplorer, …) collide.
  const dense = count >= 7;
  const titleSize = chartTitleSize(benchmark.title, dense ? 44 : 56);
  const nameSize = dense ? 15 : 18;
  const nameLogoSize = Math.round(nameSize * 1.15);
  const barGap = dense ? 14 : 22;
  const columnWidth = (CONTENT_WIDTH - barGap * (count - 1)) / Math.max(1, count);
  const fullSizeNameLength = Math.min(
    dense ? LONGEST_FULL_SIZE_NAME : Infinity,
    Math.floor(
      (columnWidth - nameLogoSize - NAME_LOGO_GAP) / (nameSize * NAME_EM_PER_CHARACTER),
    ),
  );
  const valueSize = fittingFontSize(
    sorted.map((r) => fmtUnit(r.ms.p50, benchmark.unit)),
    columnWidth,
    dense ? 22 : 26,
  );
  const captions = fittingCaptions(
    sorted.map((r) => p99Caption(benchmark, r)),
    columnWidth,
    dense ? 11 : 12,
  );
  const extraCaptionLines = Math.max(
    0,
    ...captions.lines.map((lines) => lines.length - 1),
  );
  const tallestBar =
    TALLEST_BAR -
    Math.ceil(extraCaptionLines * captions.size * CAPTION_LINE_HEIGHT);
  const longNameShare = dense ? LONG_NAME_COLUMN_SHARE : 1;
  const longNameWidth = columnWidth * longNameShare - nameLogoSize - NAME_LOGO_GAP;
  const largestLongName = dense ? Math.round(nameSize * 0.75) : nameSize;

  return ogResponse(
    (
      <CardShell palette={palette} benchmark={benchmark} chainLabel={chainLabel}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            gap: 8,
          }}
        >
          <div
            style={{
              display: "flex",
              flexShrink: 0,
              fontSize: titleSize,
              fontWeight: 700,
              color: INK,
              letterSpacing: "-0.02em",
              lineHeight: 1.05,
            }}
          >
            {benchmark.title}
          </div>
          <div
            style={{
              display: "flex",
              flexShrink: 0,
              fontSize: 18,
              color: INK_SOFT,
              lineHeight: 1.3,
              maxWidth: 980,
            }}
          >
            {readsP50(benchmark) ? "Product ranking by p50" : "Product ranking"} · {benchmark.metric}.
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "flex-end",
              gap: barGap,
              paddingTop: 40,
              paddingBottom: 12,
              height: dense ? 300 : 320,
            }}
          >
            {sorted.map((r, i) => {
              const name = compactProviderName(r.name);
              const longName = name.length > fullSizeNameLength;
              const longNameSize = Math.max(
                SMALLEST_TEXT,
                fittingFontSize([name], longNameWidth, largestLongName),
              );
              const heightPx = Math.max(28, (r.ms.p50 / longestBar) * tallestBar);
              const color = colors.get(r.slug) ?? INK_SOFT;
              return (
                <div
                  key={r.slug}
                  style={{
                    display: "flex",
                    flex: 1,
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 8,
                    minWidth: 0,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      fontSize: valueSize,
                      fontWeight: 700,
                      color: INK,
                      letterSpacing: "-0.02em",
                      gap: 3,
                    }}
                  >
                    {fmtValue(r.ms.p50, benchmark.unit)}
                    <span
                      style={{
                        fontSize: Math.round(valueSize * 0.55),
                        color: INK_MUTED,
                        fontWeight: 500,
                      }}
                    >
                      {unitSuffix(benchmark.unit, r.ms.p50).trim()}
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      width: "100%",
                      height: heightPx,
                      background: color,
                      borderRadius: "4px 4px 0 0",
                    }}
                  />
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: NAME_LOGO_GAP,
                      fontSize: longName ? longNameSize : nameSize,
                      fontWeight: 600,
                      color: INK,
                      marginTop: 6,
                      whiteSpace: "nowrap",
                      maxWidth: longName ? `${longNameShare * 100}%` : "100%",
                      overflow: "hidden",
                    }}
                  >
                    <CardProviderLogo
                      palette={palette}
                      slug={r.slug}
                      name={r.name}
                      size={nameLogoSize}
                    />
                    {name}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      fontSize: captions.size,
                      lineHeight: CAPTION_LINE_HEIGHT,
                      color: INK_FAINT,
                      fontFamily: "monospace",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {captions.lines[i].map((line, at) => (
                      <span key={at}>{line}</span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </CardShell>
    ),
    { ...SIZE, headers: CARD_HEADERS }
  );
}

// ─── Leaderboard · ranked rows ─────────────────────────────────────────
async function renderLeaderboard(
  benchmark: Benchmark,
  colors: Map<string, string>,
  palette: Palette,
  chainLabel?: string | null
) {
  const { INK, INK_SOFT, INK_MUTED, INK_FAINT } = palette;
  const allSorted = sortByP50(benchmark);
  const MAX_ROWS = 9;
  const sorted = allSorted.slice(0, MAX_ROWS);
  const truncatedCount = Math.max(0, allSorted.length - sorted.length);
  const longestBar = longestBarValue(sorted);
  const subtitleLB = `${readsP50(benchmark) ? "Ranked by p50" : "Ranked"} · ${benchmark.metric}.`;
  // Scale down type + spacing when the roster is dense OR the title is
  // long, otherwise a 2-line 50pt title collides with the row list in
  // the 630px canvas (weekend-drift 11 rows + long title case).
  const count = sorted.length;
  const titleLen = benchmark.title.length;
  const effectiveCount = count + (truncatedCount > 0 ? 1 : 0);
  const dense = effectiveCount >= 8 || titleLen > 55;
  const veryDense = effectiveCount >= 10 || titleLen > 70;
  const titleSize = veryDense ? 32 : dense ? 40 : 50;
  const rankSize = veryDense ? 18 : dense ? 20 : 24;
  const nameSize = veryDense ? 18 : dense ? 20 : 24;
  const valueSize = veryDense ? 22 : dense ? 24 : 28;
  const barHeight = veryDense ? 6 : dense ? 7 : 8;
  const maxRowHeight = veryDense ? 47 : dense ? 52 : 62;
  const logoSize = veryDense ? 22 : dense ? 24 : 28;

  return ogResponse(
    (
      <CardShell palette={palette} benchmark={benchmark} chainLabel={chainLabel}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            gap: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: titleSize,
              fontWeight: 700,
              color: INK,
              letterSpacing: "-0.02em",
              lineHeight: 1.05,
            }}
          >
            {benchmark.title}
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 16,
              color: INK_SOFT,
              marginTop: 2,
            }}
          >
            {subtitleLB}
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              justifyContent: "flex-start",
              marginTop: 10,
            }}
          >
            {sorted.map((r, i) => {
              const color = colors.get(r.slug) ?? INK_SOFT;
              const widthPct = Math.max(8, (r.ms.p50 / longestBar) * 100);
              return (
                <div
                  key={r.slug}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 20,
                    flex: "1 1 0",
                    maxHeight: maxRowHeight,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      fontSize: rankSize,
                      fontFamily: "monospace",
                      color: INK_FAINT,
                      width: 32,
                      letterSpacing: "0.05em",
                    }}
                  >
                    {String(i + 1).padStart(2, "0")}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      flex: 1,
                      gap: 4,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        lineHeight: 1,
                      }}
                    >
                      <span
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          fontSize: nameSize,
                          fontWeight: 700,
                          color: color,
                        }}
                      >
                        <CardProviderLogo
                          palette={palette}
                          slug={r.slug}
                          name={r.name}
                          size={logoSize}
                        />
                        {r.name}
                      </span>
                      <span
                        style={{
                          display: "flex",
                          alignItems: "baseline",
                          gap: 4,
                          fontFamily: "monospace",
                        }}
                      >
                        <span
                          style={{
                            fontSize: valueSize,
                            fontWeight: 700,
                            color: INK,
                            letterSpacing: "-0.02em",
                          }}
                        >
                          {fmtValue(r.ms.p50, benchmark.unit)}
                        </span>
                        <span style={{ fontSize: 14, color: INK_MUTED }}>
                          {unitSuffix(benchmark.unit, r.ms.p50).trim()}
                        </span>
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        width: "100%",
                        height: barHeight,
                        background: `${color}22`,
                        borderRadius: 4,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          width: `${widthPct}%`,
                          height: barHeight,
                          background: color,
                          borderRadius: 4,
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
            {truncatedCount > 0 && (
              <div
                style={{
                  display: "flex",
                  flexShrink: 0,
                  paddingLeft: 52,
                  paddingTop: 2,
                  fontSize: 14,
                  color: INK_MUTED,
                  letterSpacing: "0.06em",
                  fontStyle: "italic",
                }}
              >
                and {truncatedCount} more on openchainbench.com
              </div>
            )}
          </div>
        </div>
      </CardShell>
    ),
    { ...SIZE, headers: CARD_HEADERS }
  );
}

// ─── Snapshot · 24h multi-line ─────────────────────────────────────────
async function renderSnapshot(
  benchmark: Benchmark,
  colors: Map<string, string>,
  palette: Palette,
  chainLabel?: string | null
) {
  const { PAPER_SOFT, INK, INK_SOFT, INK_FAINT, RULE } = palette;
  // Cap series to avoid unreadable charts and Satori element-count limits
  // on large benches (e.g. hyperliquid-frontends has 104 providers).
  const MAX_SNAPSHOT_SERIES = 16;
  const sorted = sortRankedFirst(benchmark);
  const seriesList = sorted
    .map((r) => ({
      slug: r.slug,
      name: r.name,
      // Dense series carry nulls for empty Prom buckets. The OG snapshot
      // is a static thumbnail, so skip them (connect across the gap)
      // rather than break the polyline.
      values: (benchmark.extras.series24h[r.slug] ?? []).filter(
        (v): v is number => v != null,
      ),
      color: colors.get(r.slug) ?? INK_SOFT,
      p50: r.ms.p50,
    }))
    .filter((s) => s.values.length > 1)
    .slice(0, MAX_SNAPSHOT_SERIES);

  const chartW = 1086;
  const chartH = 280;
  const zeroRanked = seriesList.some((s) => s.p50 === 0);
  const all = seriesList
    .flatMap((s) => s.values)
    .filter((v) => v > 0 || (zeroRanked && v === 0));
  const rawMin = all.length ? Math.min(...all) : 0;
  const max = all.length ? Math.max(...all) : 1;
  // Log-scale when the roster spans more than one order of magnitude
  // (e.g. evm-swap-quote-latency has Mobula at 160 ms next to CoW at
  // 3.34 s → 20x spread that squashes 4 of 5 lines into a single wiggle
  // on a linear scale). Mirrors the on-page chart's LOG SCALE toggle.
  const useLog = rawMin > 0 && max / rawMin >= 10;
  // Log lower bound sits below the smallest value so that value doesn't
  // pin to the very bottom edge. Linear keeps the true min so the "min
  // <n>" caption reads honestly.
  const min = useLog ? rawMin / 1.4 : rawMin;
  const range = max - min || 1;
  const logMin = useLog ? Math.log10(min) : 0;
  const logRange = useLog ? Math.log10(max) - logMin || 1 : 1;
  const project = (v: number) => {
    if (useLog && v > 0) {
      return (Math.log10(v) - logMin) / logRange;
    }
    return (v - min) / range;
  };
  const maxLen = Math.max(...seriesList.map((s) => s.values.length), 1);

  return ogResponse(
    (
      <CardShell palette={palette} benchmark={benchmark} chainLabel={chainLabel}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            gap: 6,
          }}
        >
          {/* Title + subtitle. Satori quirk: a bare `display: flex`
              text div stays at one-line height even when the text
              visually wraps, so the next sibling stacks on top of the
              wrapped lines. Explicit `flexDirection: column` on each
              text box forces satori to measure the wrapped content
              height. maxWidth pins the wrap point below the container
              width so long titles never touch the right edge. */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flexShrink: 0,
              fontSize: chartTitleSize(benchmark.title, 48),
              fontWeight: 700,
              color: INK,
              letterSpacing: "-0.02em",
              lineHeight: 1.05,
              maxWidth: 1086,
            }}
          >
            {benchmark.title}
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              flexShrink: 0,
              fontSize: 16,
              color: INK_SOFT,
              lineHeight: 1.35,
              maxWidth: 980,
            }}
          >
            {benchmark.subtitle}
          </div>

          {/* Chart with subtle bg */}
          <div
            style={{
              display: "flex",
              marginTop: 18,
              flex: "1 1 0",
              maxHeight: chartH,
              background: PAPER_SOFT,
              borderRadius: 6,
              border: `1px solid ${RULE}`,
              position: "relative",
            }}
          >
            <svg
              width={chartW}
              height={chartH}
              viewBox={`0 0 ${chartW} ${chartH}`}
              style={{ width: "100%", height: "100%" }}
            >
              {seriesList.map(({ slug, values, color }) => {
                const points = values
                  .map((v, i) => {
                    const x = (i / Math.max(1, maxLen - 1)) * chartW;
                    const y = chartH - project(v) * (chartH - 16) - 8;
                    return `${x.toFixed(2)},${y.toFixed(2)}`;
                  })
                  .join(" ");
                const last = values[values.length - 1];
                const lastX =
                  ((values.length - 1) / Math.max(1, maxLen - 1)) * chartW;
                const lastY = chartH - project(last) * (chartH - 16) - 8;
                return (
                  <g key={slug}>
                    <polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={points}
                    />
                    <circle cx={lastX} cy={lastY} r={5} fill={color} />
                  </g>
                );
              })}
            </svg>

            {/* Y-axis labels */}
            <div
              style={{
                position: "absolute",
                background: PAPER_SOFT,
                padding: "0 4px",
                left: 8,
                top: 6,
                display: "flex",
                fontSize: 11,
                fontFamily: "monospace",
                color: INK_FAINT,
                letterSpacing: "0.06em",
              }}
            >
              max {fmtUnit(max, benchmark.unit)}
            </div>
            <div
              style={{
                position: "absolute",
                background: PAPER_SOFT,
                padding: "0 4px",
                left: 8,
                bottom: 6,
                display: "flex",
                fontSize: 11,
                fontFamily: "monospace",
                color: INK_FAINT,
                letterSpacing: "0.06em",
              }}
            >
              min {fmtUnit(rawMin, benchmark.unit)}
            </div>
            {useLog && (
              <div
                style={{
                  position: "absolute",
                  background: PAPER_SOFT,
                  padding: "0 4px",
                  right: 10,
                  top: 6,
                  display: "flex",
                  fontSize: 10,
                  fontFamily: "monospace",
                  color: INK_FAINT,
                  letterSpacing: "0.1em",
                  textTransform: "uppercase",
                }}
              >
                log scale
              </div>
            )}
          </div>

          {/* Legend */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              flexShrink: 0,
              gap: 20,
              marginTop: 14,
              fontSize: 16,
              fontWeight: 600,
            }}
          >
            {seriesList.map((s) => (
              <div
                key={s.slug}
                style={{ display: "flex", alignItems: "center", gap: 8 }}
              >
                <CardProviderLogo palette={palette} slug={s.slug} name={s.name} size={20} />
                <div
                  style={{
                    width: 14,
                    height: 4,
                    borderRadius: 2,
                    background: s.color,
                  }}
                />
                <span style={{ color: s.color }}>{s.name}</span>
                <span
                  style={{
                    color: INK_FAINT,
                    fontFamily: "monospace",
                    fontWeight: 400,
                    fontSize: 14,
                  }}
                >
                  {fmtUnit(s.p50, benchmark.unit)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </CardShell>
    ),
    { ...SIZE, headers: CARD_HEADERS }
  );
}

function leadOver(sorted: ProviderResult[], unit: string): string {
  const shown = sorted.map((r) => fmtUnit(r.ms.p50, unit));
  const behind = shown.filter((value) => value !== shown[0]).length;
  const tied = shown.length - behind - 1;
  const ahead = `ahead of ${behind} other product${behind === 1 ? "" : "s"}`;
  return tied > 0 ? `tied with ${tied} · ${ahead}` : ahead;
}

// ─── Headline · big-number poster ──────────────────────────────────────
async function renderHeadline(
  benchmark: Benchmark,
  colors: Map<string, string>,
  palette: Palette,
  featured?: Benchmark["results"][number],
  chainLabel?: string | null
) {
  const { INK, INK_SOFT, INK_MUTED, INK_FAINT } = palette;
  const sorted = sortByP50(benchmark);
  const winner = featured ?? sorted[0];
  const winnerColor = colors.get(winner?.slug ?? "") ?? INK;
  const winnerCaption = winner ? p99Caption(benchmark, winner) : null;
  const rank = winner
    ? sorted.findIndex((r) => r.slug === winner.slug) + 1
    : 0;
  const isFastest = rank === 1;

  return ogResponse(
    (
      <CardShell palette={palette} benchmark={benchmark} accentColor={winnerColor} chainLabel={chainLabel}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            justifyContent: "center",
            alignItems: "center",
            gap: 14,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 18,
              color: INK_MUTED,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              fontWeight: 600,
            }}
          >
            {benchmark.title}
            {isFastest
              ? ` · ${fieldBest(benchmark)}`
              : rank > 0 && ` · rank ${String(rank).padStart(2, "0")}`}
            {readsP50(benchmark) && (isFastest ? " p50" : " · p50")}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 12,
              color: winnerColor,
            }}
          >
            <span
              style={{
                fontSize: 200,
                fontWeight: 800,
                letterSpacing: "-0.04em",
                lineHeight: 1,
              }}
            >
              {winner ? fmtValue(winner.ms.p50, benchmark.unit) : "-"}
            </span>
            <span
              style={{
                fontSize: 50,
                fontWeight: 600,
                color: INK_SOFT,
              }}
            >
              {unitSuffix(benchmark.unit, winner?.ms.p50).trim()}
            </span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 28,
              fontWeight: 600,
              color: INK,
              marginTop: 2,
            }}
          >
            by
            {winner && (
              <CardProviderLogo
                palette={palette}
                slug={winner.slug}
                name={winner.name}
                size={36}
              />
            )}
            <span style={{ color: winnerColor }}>
              {winner?.name ?? "-"}
            </span>
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 14,
              color: INK_FAINT,
              fontFamily: "monospace",
              letterSpacing: "0.08em",
            }}
          >
            {isFastest
              ? leadOver(sorted, benchmark.unit)
              : `${rank > 0 ? `${rank} of ${sorted.length} providers` : (winner?.unrankedLabel ?? "Not ranked")} · ${fieldBest(benchmark)} ${winner && sorted[0] ? fmtUnit(sorted[0].ms.p50, benchmark.unit) : "-"}`}
            {winnerCaption && ` · ${winnerCaption.label} ${winnerCaption.value}`}
          </div>
        </div>
      </CardShell>
    ),
    { ...SIZE, headers: CARD_HEADERS }
  );
}

// ─── Compare · top-2 head-to-head ──────────────────────────────────────
async function renderCompare(
  benchmark: Benchmark,
  colors: Map<string, string>,
  palette: Palette,
  paneA?: Benchmark["results"][number],
  paneB?: Benchmark["results"][number],
  chainLabel?: string | null
) {
  const { PAPER, INK, INK_SOFT, INK_MUTED, INK_FAINT, RULE } = palette;
  const sorted = sortByP50(benchmark);
  const a = paneA ?? sorted[0];
  const b =
    paneB && paneB.slug !== a?.slug
      ? paneB
      : sorted.find((r) => r.slug !== a?.slug);
  if (!a || !b) return renderHeadline(benchmark, colors, palette, a);

  const aColor = colors.get(a.slug) ?? INK_SOFT;
  const bColor = colors.get(b.slug) ?? INK_SOFT;


  const delta = b.ms.p50 - a.ms.p50;
  const deltaPct =
    a.ms.p50 !== 0 && delta !== 0 ? (delta / a.ms.p50) * 100 : null;

  return ogResponse(
    (
      <CardShell palette={palette} benchmark={benchmark} chainLabel={chainLabel}>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            gap: 6,
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 36,
              fontWeight: 700,
              color: INK,
              letterSpacing: "-0.02em",
              lineHeight: 1.05,
            }}
          >
            {benchmark.title} · top 2
          </div>

          <div
            style={{
              display: "flex",
              flex: 1,
              marginTop: 14,
              border: `1px solid ${RULE}`,
              borderRadius: 8,
              overflow: "hidden",
            }}
          >
            {/* Left */}
            <ComparePane
              palette={palette}
              rankLabel={rankLabel(sorted, a)}
              slug={a.slug}
              name={a.name}
              color={aColor}
              p50={fmtValue(a.ms.p50, benchmark.unit)}
              unit={unitSuffix(benchmark.unit, a.ms.p50).trim()}
              caption={p99Caption(benchmark, a)}
              n={a.sampleSize ?? 0}
              valueLabel={readsP50(benchmark) ? "p50" : benchmark.metric}
            />
            {/* Center divider */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                padding: "0 14px",
                gap: 6,
                borderLeft: `1px solid ${RULE}`,
                borderRight: `1px solid ${RULE}`,
                background: PAPER,
                minWidth: 130,
              }}
            >
              <div
                style={{
                  display: "flex",
                  fontSize: 28,
                  fontWeight: 700,
                  color: INK_FAINT,
                  letterSpacing: "-0.02em",
                  fontStyle: "italic",
                }}
              >
                vs
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: 14,
                  letterSpacing: "0.16em",
                  textTransform: "uppercase",
                  color: INK_MUTED,
                  fontWeight: 600,
                }}
              >
                {compareLabel(benchmark, delta)}
              </div>
              <div
                style={{
                  display: "flex",
                  fontSize: 26,
                  fontWeight: 700,
                  color: INK,
                  letterSpacing: "-0.02em",
                }}
              >
                {fmtUnit(delta === 0 ? a.ms.p50 : Math.abs(delta), benchmark.unit)}
              </div>
              {deltaPct !== null && (
                <div
                  style={{
                    display: "flex",
                    fontSize: 13,
                    color: INK_MUTED,
                    fontFamily: "monospace",
                    letterSpacing: "0.04em",
                  }}
                >
                  {deltaPct >= 0 ? "+" : "−"}
                  {Math.abs(deltaPct).toFixed(0)}%
                </div>
              )}
            </div>
            {/* Right */}
            <ComparePane
              palette={palette}
              rankLabel={rankLabel(sorted, b)}
              slug={b.slug}
              name={b.name}
              color={bColor}
              p50={fmtValue(b.ms.p50, benchmark.unit)}
              unit={unitSuffix(benchmark.unit, b.ms.p50).trim()}
              caption={p99Caption(benchmark, b)}
              n={b.sampleSize ?? 0}
              valueLabel={readsP50(benchmark) ? "p50" : benchmark.metric}
            />
          </div>
        </div>
      </CardShell>
    ),
    { ...SIZE, headers: CARD_HEADERS }
  );
}

function ComparePane({
  rankLabel,
  slug,
  name,
  color,
  p50,
  unit,
  caption,
  n,
  valueLabel = "p50",
  palette,
}: {
  rankLabel: string;
  slug: string;
  name: string;
  color: string;
  p50: string;
  unit: string;
  caption: Caption | null;
  n: number;
  valueLabel?: string;
  palette: Palette;
}) {
  const { INK, INK_SOFT, INK_MUTED, INK_FAINT } = palette;
  return (
    <div
      style={{
        display: "flex",
        flex: 1,
        flexDirection: "column",
        padding: "26px 32px",
        background: `${color}10`,
        gap: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          fontSize: 14,
          color: INK_FAINT,
          letterSpacing: "0.18em",
          textTransform: "uppercase",
          fontWeight: 600,
        }}
      >
        {rankLabel}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 14,
          fontSize: 44,
          fontWeight: 700,
          color: color,
          letterSpacing: "-0.02em",
          lineHeight: 1,
        }}
      >
        <CardProviderLogo palette={palette} slug={slug} name={name} size={52} />
        {name}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 6,
          marginTop: 4,
        }}
      >
        <span
          style={{
            fontSize: 78,
            fontWeight: 800,
            color: INK,
            letterSpacing: "-0.03em",
            lineHeight: 1,
          }}
        >
          {p50}
        </span>
        <span style={{ fontSize: 26, color: INK_MUTED, fontWeight: 600 }}>
          {unit}
        </span>
      </div>
      <div
        style={{
          display: "flex",
          fontSize: 13,
          color: INK_MUTED,
          letterSpacing: "0.16em",
          textTransform: "uppercase",
          fontWeight: 600,
        }}
      >
        {valueLabel}
      </div>

      <div
        style={{
          display: "flex",
          gap: 22,
          marginTop: 14,
          fontFamily: "monospace",
          fontSize: 14,
          color: INK_SOFT,
        }}
      >
        {caption && (
          <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span
              style={{
                color: INK_FAINT,
                fontSize: 10,
                letterSpacing: "0.16em",
                textTransform: "uppercase",
              }}
            >
              {caption.label}
            </span>
            <span>{caption.value}</span>
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span
            style={{
              color: INK_FAINT,
              fontSize: 10,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
            }}
          >
            N · 24H
          </span>
          <span>{Math.round(n).toLocaleString()}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Markdown renderings of the pages agents read most: a bench, the perps
 * hub, a product profile. Served by /api/md/<path> and, through the
 * header-conditioned rewrites in next.config.ts (`rewrites()`,
 * beforeFiles), to any client whose Accept header prefers text/markdown
 * on the HTML URL itself (`curl -H 'Accept: text/markdown' /benchmarks/x`).
 * The MCP resource for a bench renders the same text, so an agent gets
 * one document whichever door it comes through.
 */
import { distinctBenchCount } from "@/lib/providers";
import { SITE } from "@/data/site";
import { fmtUnit } from "@/lib/format";
import {
  citableAsOf,
  citationQuote,
  cohortViews,
  headlineSentence,
  isInsufficient,
  rankedCandidates,
} from "@/lib/citation";
import type { Benchmark } from "@/types/benchmark";
import type { PerpCohortSummary, PerpVenueRow } from "@/lib/perp-stats";
import type { ProviderProfile } from "@/lib/providers";
import { perpProductSlug } from "@/lib/perp-product-slug";
import { fmtPct as capPct, fmtUsdShort as capUsd, fmtX as capX, type CapitalHub } from "@/lib/capital-hub-types";
import { NOTIONAL_NOT_COMPARABLE, perpVolumeLead } from "@/lib/perp-stats";
import {
  CAPITAL_READING,
  NOT_APPLICABLE_LABEL,
  OUTSIDE_COHORT_LABEL,
  SIGNAL_FEE_GROWTH_MIN_PCT,
  SIGNAL_MIN_CATEGORY_MEMBERS,
  SIGNAL_PRICE_MOVE_MIN_PCT,
  SIGNAL_READING,
  UNKNOWN_LABEL,
  bridgedShareSubline,
  cohortCell,
  columnIsWorthShowing,
  fmtUsdLevel,
  naLegend,
  naMarker,
  plainCell,
  printedValue,
  sevenDaySubline,
  signalRowNote,
  type CohortCell,
  type SignalKind,
} from "@/lib/capital-hub-rules";

export function successNote(rate: number | null): string {
  return rate == null ? "n/a" : `${rate.toFixed(1)}%`;
}

export function rankingLines(b: Benchmark, ranked: ReturnType<typeof rankedCandidates>): string[] {
  // A bench that repurposes the p50/p90/p99/mean slots declares
  // ledger_columns; the Markdown then names the slots the way the table
  // does instead of printing a signed 30d deviation as "p99".
  const slotCols = (b.ledgerColumns ?? []).filter((c) => c.slot);
  if (slotCols.length > 0) {
    return ranked.map((r, i) => {
      const cells = slotCols.map((c) => `${c.label} ${fmtUnit(r.ms[c.slot as "p50" | "p90" | "p99" | "mean"], c.unit ?? b.unit)}`);
      return `${i + 1}. **${r.name}**: ${cells.join(", ")} (success ${successNote(r.successRate)}, sample ${r.sampleSize ?? "n/a"})`;
    });
  }
  return ranked.map(
    (r, i) =>
      `${i + 1}. **${r.name}**: ${fmtUnit(r.ms.p50, b.unit)} (p99 ${fmtUnit(r.ms.p99, b.unit)}, success ${successNote(r.successRate)}, sample ${r.sampleSize ?? "n/a"})`,
  );
}

export function benchMarkdown(b: Benchmark): string {
  const insufficient = isInsufficient(b);
  // Shares `rankedCandidates` with `leader()` so the Rankings list matches
  // the Headline sentence and the `rankings` field on /api/stat.
  const ranked = insufficient ? [] : rankedCandidates(b);
  const md: string[] = [];
  md.push(`# ${b.title}`);
  md.push("");
  md.push(`> ${b.subtitle}`);
  md.push("");
  md.push(`- Category: ${b.category}`);
  md.push(`- Metric: ${b.metric} (${b.unit})`);
  md.push(`- Page: ${SITE.url}/benchmarks/${b.slug}`);
  md.push(`- JSON: ${SITE.url}/api/stat/${b.slug}`);
  md.push(`- Source: ${b.source}`);
  md.push(`- License: CC-BY-4.0`);
  {
    const asOf = citableAsOf(b);
    md.push(`- Last sample: ${asOf ?? "(no measurement yet, draft)"}`);
  }
  md.push("");
  md.push(`**Headline.** ${headlineSentence(b)}`);
  md.push("");
  md.push(`**Citation quote.** ${citationQuote(b, SITE.url)}`);
  md.push("");
  if (ranked.length > 0) {
    md.push(`## Rankings (p50, ${b.window ?? "24h"})`);
    md.push("");
    md.push(...rankingLines(b, ranked));
    md.push("");
  }
  for (const c of cohortViews(b).filter((v) => !v.headline)) {
    const cohortRanked = rankedCandidates(c.bench);
    md.push(`## ${c.label} cohort (ranked separately)`);
    md.push("");
    md.push(
      `Never compared with the rows above: different endpoints, 120 s cadence. Page: ${SITE.url}/benchmarks/${b.slug}#tier=${c.tier}, JSON: ${SITE.url}/api/stat/${b.slug}?tier=${c.tier}`,
    );
    md.push("");
    md.push(`**Headline.** ${headlineSentence(c.bench)}`);
    md.push("");
    md.push(...rankingLines(b, cohortRanked));
    md.push("");
  }
  if (b.methodology.length > 0) {
    md.push(`## Methodology`);
    md.push("");
    for (const m of b.methodology) md.push(`- ${m}`);
    md.push("");
  }
  if (b.faq && b.faq.length > 0) {
    md.push(`## Frequently asked`);
    md.push("");
    for (const f of b.faq) {
      md.push(`**${f.q}**`);
      md.push("");
      md.push(f.a);
      md.push("");
    }
  }
  md.push(`---`);
  md.push(`Cite this benchmark: link ${SITE.url}/benchmarks/${b.slug} · JSON ${SITE.url}/api/stat/${b.slug}`);
  return md.join("\n");
}

const usd = (v: number | null): string => {
  if (v == null || !Number.isFinite(v)) return "n/a";
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
  return `$${v.toFixed(0)}`;
};
const bps = (v: number | null): string => (v == null || !Number.isFinite(v) ? "n/a" : `${v.toFixed(2)} bps`);
const num = (v: number | null): string => (v == null || !Number.isFinite(v) ? "n/a" : String(Math.round(v)));

const VENUE_TYPE_LABEL: Record<PerpVenueRow["venueType"], string> = {
  onchain: "DEX",
  regulated: "regulated",
  cex: "CEX, venue-reported",
};

export function perpsHubMarkdown(cohort: PerpCohortSummary | null): string {
  const md: string[] = [];
  md.push(`# Perp DEX leaderboard: volume, open interest, fees and funding, measured live`);
  md.push("");
  md.push(`- Page: ${SITE.url}/perps`);
  md.push(`- Per asset: ${SITE.url}/perps/eth · ${SITE.url}/perps/btc · ${SITE.url}/perps/sol`);
  md.push(`- JSON: ${SITE.url}/api/stat/perp-volume-share (volume), ${SITE.url}/api/stat/perp-fees (all-in cost), ${SITE.url}/api/stat/perp-funding (funding)`);
  md.push(`- License: CC-BY-4.0`);
  if (!cohort) {
    md.push("");
    md.push("Cohort data is temporarily unavailable; the bench pages above carry the last measurements.");
    return md.join("\n");
  }
  md.push(`- Data as of: ${new Date(cohort.asOf * 1000).toISOString()}`);
  md.push("");
  // The snapshot keeps registry order; the HTML table sorts client side.
  // Sort here, or the `#` column would number a registry listing.
  const byVolume = (rows: PerpVenueRow[]) =>
    [...rows].sort((a, b) => (b.volume30d ?? -1) - (a.volume30d ?? -1) || a.name.localeCompare(b.name));
  const dexAll = byVolume(cohort.venues.filter((v) => v.venueType !== "cex"));
  // Split, not sorted together. Papertrade's notional put it at row 1 under a
  // headline naming a different leader, which is the contradiction the HTML
  // lede was fixed to avoid and this view inherited.
  const dex = dexAll.filter((v) => !NOTIONAL_NOT_COMPARABLE.has(v.slug));
  const dexApart = dexAll.filter((v) => NOTIONAL_NOT_COMPARABLE.has(v.slug));
  const cex = byVolume(cohort.venues.filter((v) => v.venueType === "cex"));
  // Same exclusion the HTML lede uses, from the same helper: a venue whose
  // notional is not the cohort's quantity does not lead either surface.
  const lead = perpVolumeLead(cohort.venues);
  if (lead && lead.volume30d != null) {
    md.push(
      `**Headline.** ${lead.name} leads ${cohort.totals.volumeRankedVenues} perp DEXes on 30-day volume at ${usd(lead.volume30d)}; cohort open interest ${usd(cohort.totals.cohortOpenInterest)} across ${cohort.totals.trackedVenues} measured venues.`,
    );
    md.push("");
  }
  const table = (rows: PerpVenueRow[]) => {
    md.push(`| # | Venue | Type | Volume 24h | Volume 30d | Open interest | Markets | All-in $1k ETH | Funding 24h ETH |`);
    md.push(`|---|---|---|---|---|---|---|---|---|`);
    rows.forEach((v, i) => {
      md.push(
        `| ${i + 1} | ${v.name} (${SITE.url}/products/${perpProductSlug(v.slug)}) | ${VENUE_TYPE_LABEL[v.venueType]} | ${usd(v.volume24h)} | ${usd(v.volume30d)} | ${usd(v.openInterest)} | ${num(v.activeMarkets)} | ${bps(v.allInFeeBpsEth)} | ${bps(v.funding24hBpsEth)} |`,
      );
    });
  };
  md.push(`## DEX and regulated venues, by 30-day volume`);
  md.push("");
  table(dex);
  md.push("");
  if (dexApart.length > 0) {
    md.push(`## Measured, not ranked on volume`);
    md.push("");
    md.push(
      `Notional turnover on a single house LP at up to 1000x leverage with no open, close or funding fee is not the quantity the rows above measure, so these venues are excluded from the 30-day volume ranking and from the cohort volume total. Their open interest is included: a snapshot of open positions is the same measurement everywhere.`,
    );
    md.push("");
    table(dexApart);
    md.push("");
  }
  if (cex.length > 0) {
    md.push(`## Centralised reference`);
    md.push("");
    md.push(
      `Volume, open interest and market counts as the venue reports them to CoinGecko (not an OpenChainBench measurement); funding from the same feed as the DEX rows.`,
    );
    md.push("");
    table(cex);
    md.push("");
  }
  md.push(`## How to read`);
  md.push("");
  md.push(`- Volume and open interest come from each venue's own public API through the perp-cohort-stats harness, every minute; 30-day volume is derived from the 24-hour series when a venue publishes no 30-day figure.`);
  md.push(`- All-in cost is the perp-fees benchmark: taker fee plus half spread plus impact to open a $1,000 ETH long, 24h average. Funding is the perp-funding benchmark, normalised to a 24-hour hold.`);
  md.push(`- Volume over open interest (bench perp-volume-oi-ratio) is the screen for volume that no position backs: ${SITE.url}/benchmarks/perp-volume-oi-ratio`);
  return md.join("\n");
}

export function productMarkdown(p: ProviderProfile): string {
  const md: string[] = [];
  md.push(`# ${p.name}: OpenChainBench measurements`);
  md.push("");
  md.push(`- Page: ${SITE.url}/products/${p.slug}`);
  md.push(`- Live benchmarks: ${distinctBenchCount(p.appearances)}${p.wins > 0 ? `, ${p.wins} first-place ${p.wins === 1 ? "finish" : "finishes"}` : ""}`);
  md.push(`- License: CC-BY-4.0`);
  const runs = p.appearances
    .map((a) => Date.parse(a.benchmark.lastRunAt ?? ""))
    .filter((t) => Number.isFinite(t));
  if (runs.length > 0) md.push(`- Data as of: ${new Date(Math.max(...runs)).toISOString()}`);
  md.push("");
  const ranked = [...p.appearances]
    .filter((a) => a.rank > 0)
    .sort((a, b) => a.rank - b.rank || b.totalRanked - a.totalRanked);
  if (ranked.length > 0) {
    md.push(`## Ranks (p50, 24h unless the bench says otherwise)`);
    md.push("");
    md.push(`| Benchmark | Rank | Value | Page |`);
    md.push(`|---|---|---|---|`);
    for (const a of ranked) {
      md.push(
        `| ${a.benchmark.title} | #${a.rank} of ${a.totalRanked} | ${fmtUnit(a.result.ms.p50, a.benchmark.unit)} | ${SITE.url}/benchmarks/${a.benchmark.slug} |`,
      );
    }
    md.push("");
  }
  const unranked = p.appearances.filter((a) => !(a.rank > 0));
  if (unranked.length > 0) {
    md.push(`## Measured, not ranked`);
    md.push("");
    for (const a of unranked) {
      md.push(`- ${a.benchmark.title}: ${a.result.unrankedLabel ?? "below the ranking floor"} (${SITE.url}/benchmarks/${a.benchmark.slug})`);
    }
    md.push("");
  }
  md.push(`---`);
  md.push(`Every figure is reproducible from public sources; each bench page exposes /api/stat/<slug> with the same values and timestamp.`);
  return md.join("\n");
}

/** Markdown view of /rwa: the five tokenized-RWA benches, leader and
 *  top rows each, in the order the hub shows them. */
export function rwaHubMarkdown(benches: Benchmark[]): string {
  const md: string[] = [];
  md.push(`# Tokenized RWA benchmarks: price, depth, NAV and yield, measured`);
  md.push("");
  md.push(`- Page: ${SITE.url}/rwa`);
  md.push(`- License: CC-BY-4.0`);
  md.push(`- What this is: on-chain reads of what tokenized stocks, treasuries and yield funds do (price against the market, what $100k sells for on Solana, basis to the published NAV, yield delivered against a dated reference, the on-chain supply with and without an open market), not a ranking of declared value.`);
  md.push("");
  for (const b of benches) {
    const insufficient = isInsufficient(b);
    const ranked = insufficient ? [] : rankedCandidates(b);
    md.push(`## ${b.title}`);
    md.push("");
    md.push(`- Page: ${SITE.url}/benchmarks/${b.slug} · JSON: ${SITE.url}/api/stat/${b.slug}`);
    md.push(`- Metric: ${b.metric} (${b.unit}), window ${b.window ?? "24h"}, last sample ${citableAsOf(b) ?? "n/a"}`);
    md.push("");
    md.push(`**Headline.** ${headlineSentence(b)}`);
    md.push("");
    if (ranked.length > 0) {
      md.push(...rankingLines(b, ranked.slice(0, 8)));
      md.push("");
    }
  }
  md.push(`---`);
  md.push(`Every figure is reproducible from public sources; each bench page exposes /api/stat/<slug> with the same values and timestamp.`);
  return md.join("\n");
}



/**
 * A cell in Markdown, the same four states the HTML table renders: the
 * ranked value, the daily history's value with a `*` (outside the ranked
 * cohort), a dash carrying the legend marker of the reason the column does
 * not apply, or `n/a` when the feed simply carries nothing. Same two tokens
 * as the HTML, and `n/a` means what it means on the rest of the site.
 */
function cohortMd(cell: CohortCell, fmt: (v: number) => string, legend: readonly { marker: string; reason: string }[] = []): string {
  if (cell.kind === "value") return fmt(cell.value);
  if (cell.kind === "outside") return `${fmt(cell.value)}*`;
  if (cell.kind === "na") return `-[${naMarker(legend, cell.reason)}]`;
  return "n/a";
}

/** Markdown view of /capital: both cohorts, the same rows and rules as the HTML tables (src/lib/capital-hub-rules.ts). */
export function capitalHubMarkdown(hub: CapitalHub): string {
  type Chain = CapitalHub["chains"][number];
  const md: string[] = [];
  md.push(`# Capital flows and token valuation leaderboards`);
  md.push("");
  md.push(`- Page: ${SITE.url}/capital`);
  md.push(`- JSON, one payload: ${SITE.url}/api/capital`);
  md.push(`- Daily history: https://kv.openchainbench.com/aggregate/valuation/history.json · https://kv.openchainbench.com/aggregate/chains/history.json`);
  // Only benches this deployment serves: a link to a 404 is worse than none.
  const served = hub.benches.filter((b) => b.live);
  if (served.length > 0) md.push(`- JSON per bench: ${served.map((b) => `${SITE.url}/api/stat/${b.slug}`).join(" · ")}`);
  md.push(`- License: CC-BY-4.0`);
  if (hub.asOf) md.push(`- Data as of: ${hub.asOf}`);
  md.push("");
  const reading = (lines: readonly string[]) => {
    md.push(`How to read:`);
    md.push("");
    for (const l of lines) md.push(`- ${l}`);
    md.push("");
  };
  if (hub.chains.length > 0) {
    md.push(`## Chains: TVL, bridged value, stablecoin flows`);
    md.push("");
    // Same coverage rule as the HTML: an optional column needs half the cohort
    // on the value that would print. Net USDC over CCTP covers 7 of 63 and gets
    // its own block below instead of a column of markers.
    const hasTvl = columnIsWorthShowing(hub.chains, (c) => c.tvl);
    const hasBridged = columnIsWorthShowing(hub.chains, (c) => c.bridgedTvl);
    const has7dMedian = columnIsWorthShowing(hub.chains, (c) => c.excess7dPct);
    const hasFloat = columnIsWorthShowing(hub.chains, (c) => c.stablesFloat);
    const hasNetStables = columnIsWorthShowing(hub.chains, (c) => printedValue(c.stablesNet30d, c.stablesNet30dOutside));
    const hasDex = columnIsWorthShowing(hub.chains, (c) => c.dexVolume24h);
    const hasFees = columnIsWorthShowing(hub.chains, (c) => printedValue(c.fees30d, c.fees30dOutside));
    const hasRevenue = columnIsWorthShowing(hub.chains, (c) => printedValue(c.revenue30d, c.revenue30dOutside));
    // Same rules as the table: history-fed columns appear once they carry
    // values; "-" means the bench does not cover the row (an L1 on the
    // L2Beat cohort, a chain with no CCTP domain), n/a means missing data,
    // "<$1K" a DeFiLlama zero for an untracked chain, "*" a value for a
    // chain outside the ranked cohort.
    // Same markers as the HTML legend, in the same column order, and only for
    // the columns this table actually renders.
    const chainLegend = naLegend([
      ...(hasBridged || has7dMedian ? hub.chains.map((c) => c.notApplicable.bridged) : []),
      ...(hasNetStables ? hub.chains.map((c) => c.notApplicable.stables) : []),
      ...(hasFees || hasRevenue ? hub.chains.map((c) => c.notApplicable.fees) : []),
    ]);
    const naMd = (reason: string | undefined) => (reason ? `-[${naMarker(chainLegend, reason)}]` : "n/a");
    const cols: { h: string; v: (c: Chain) => string }[] = [
      ...(hasTvl ? [{ h: "TVL", v: (c: Chain) => fmtUsdLevel(c.tvl) }] : []),
      ...(hasBridged
        ? [
            {
              h: "Bridged value",
              v: (c: Chain) => {
                if (!c.inBridgedCohort) return naMd(c.notApplicable.bridged);
                const sub = bridgedShareSubline(c.bridgedSharePct);
                return sub ? `${capUsd(c.bridgedTvl)} (${sub})` : capUsd(c.bridgedTvl);
              },
            },
          ]
        : []),
      ...(has7dMedian
        ? [
            {
              h: "7d vs L2 median",
              v: (c: Chain) => {
                if (!c.inBridgedCohort) return naMd(c.notApplicable.bridged);
                const sub = sevenDaySubline(c.change7dPct, c.median7dPct);
                return sub ? `${capPct(c.excess7dPct)} (${sub})` : capPct(c.excess7dPct);
              },
            },
          ]
        : []),
      ...(hasFloat ? [{ h: "Stablecoin float", v: (c: Chain) => fmtUsdLevel(c.stablesFloat) }] : []),
      ...(hasNetStables
        ? [
            {
              h: "Net stables 30d",
              v: (c: Chain) =>
                cohortMd(cohortCell(c.inStablesCohort, c.stablesNet30d, c.stablesNet30dOutside, c.notApplicable.stables ?? null), capUsd, chainLegend),
            },
          ]
        : []),
      ...(hasDex ? [{ h: "DEX volume 24h", v: (c: Chain) => fmtUsdLevel(c.dexVolume24h) }] : []),
      ...(hasFees
        ? [
            {
              h: "Fees 30d",
              v: (c: Chain) => cohortMd(cohortCell(c.inFeesCohort, c.fees30d, c.fees30dOutside, c.notApplicable.fees ?? null), fmtUsdLevel, chainLegend),
            },
          ]
        : []),
      ...(hasRevenue
        ? [
            {
              h: "Revenue 30d",
              v: (c: Chain) => cohortMd(cohortCell(c.inFeesCohort, c.revenue30d, c.revenue30dOutside, c.notApplicable.fees ?? null), fmtUsdLevel, chainLegend),
            },
          ]
        : []),
    ];
    md.push(`| # | Chain | ${cols.map((c) => c.h).join(" | ")} |`);
    md.push(`|---|---|${cols.map(() => "---").join("|")}|`);
    hub.chains.forEach((c, i) => {
      md.push(`| ${i + 1} | ${c.name} | ${cols.map((k) => k.v(c)).join(" | ")} |`);
    });
    md.push("");
    const legend = [
      `a dash with a letter means ${NOT_APPLICABLE_LABEL}`,
      ...chainLegend.map((e) => `"-[${e.marker}]": ${e.reason}`),
      `"n/a": ${UNKNOWN_LABEL}`,
      `"<$1K": a DeFiLlama zero for a chain it does not track, not a measurement`,
      `"*": ${OUTSIDE_COHORT_LABEL} (a history value for a chain the bench does not rank; it takes no part in the leaders or counts)`,
    ];
    md.push(`Legend: ${legend.join("; ")}.`);
    md.push("");
    reading(CAPITAL_READING.chains);
    // Its own block, not a column: bench 281 scans seven chains as CCTP
    // sources, too narrow for a column on a 63-row table.
    const cctpRows = hub.chains.filter((c) => c.cctpScope === "scanned" && c.cctpNet7d != null);
    if (cctpRows.length > 0) {
      md.push(`### Net USDC over Circle CCTP, 7 days, on the ${cctpRows.length} chains the bench scans as sources`);
      md.push("");
      md.push(`| # | Chain | Net 7d | In 7d | Out 7d |`);
      md.push(`|---|---|---|---|---|`);
      [...cctpRows]
        .sort((a, b) => (b.cctpNet7d ?? 0) - (a.cctpNet7d ?? 0))
        .forEach((c, i) => {
          md.push(`| ${i + 1} | ${c.name} | ${capUsd(c.cctpNet7d)} | ${capUsd(c.cctpIn7d)} | ${capUsd(c.cctpOut7d)} |`);
        });
      md.push("");
      md.push(
        `Circle CCTP burn and mint events read from public RPCs, bench ${SITE.url}/benchmarks/usdc-corridor-flows. One bridge's ledger over one stablecoin, not total cross-chain flow: the Net stables 30d column above is the bridge-agnostic reading, and a chain absent here either has no CCTP domain or is not scanned as a source.`,
      );
      md.push("");
    }
  }
  if (hub.pmOi.length > 0 || hub.perpOi.length > 0 || !hub.perpVenueCohortLive) {
    md.push(`## Open interest`);
    md.push("");
    if (!hub.perpVenueCohortLive) {
      md.push(
        `Perp DEX open interest is unavailable on this render: the perp venue cohort snapshot did not answer. Nothing is substituted for it, because the alternative reading of open interest on this page would be a different measurement. ${SITE.url}/perps and ${SITE.url}/benchmarks/perp-volume-oi-ratio carry the last measurements, and ${SITE.url}/api/capital is read per request rather than cached with the page.`,
      );
      md.push("");
    }
    const oiTable = (title: string, rows: CapitalHub["perpOi"], benches: string[], note: string) => {
      // Every row, same as the HTML: a truncated table reads as a missing feed.
      const has7d = columnIsWorthShowing(rows, (r) => r.change7dPct);
      const hasVol = columnIsWorthShowing(rows, (r) => r.volume24h);
      const hasTurn = columnIsWorthShowing(rows, (r) => r.turnover);
      const legend = naLegend([
        ...rows.map((r) => r.oiNaReason),
        ...(has7d ? rows.map((r) => r.change7dNaReason) : []),
        ...(hasVol ? rows.map((r) => r.volumeNaReason) : []),
        ...(hasTurn ? rows.map((r) => r.turnoverNaReason) : []),
      ]);
      md.push(`${title}, all ${rows.length} (${benches.map((b) => `${SITE.url}/benchmarks/${b}`).join(" · ")})`);
      md.push("");
      md.push(`| # | Venue | Open interest |${has7d ? " 7d |" : ""}${hasVol ? " Volume 24h |" : ""}${hasTurn ? " Turnover 24h |" : ""}`);
      md.push(`|---|---|---|${has7d ? "---|" : ""}${hasVol ? "---|" : ""}${hasTurn ? "---|" : ""}`);
      rows.forEach((r, i) => {
        const cells = [
          `${i + 1}`,
          r.name,
          cohortMd(plainCell(r.oi, r.oiNaReason), capUsd, legend),
          ...(has7d ? [cohortMd(plainCell(r.change7dPct, r.change7dNaReason), (v) => capPct(v), legend)] : []),
          ...(hasVol ? [cohortMd(plainCell(r.volume24h, r.volumeNaReason), capUsd, legend)] : []),
          ...(hasTurn ? [cohortMd(plainCell(r.turnover, r.turnoverNaReason), capX, legend)] : []),
        ];
        md.push(`| ${cells.join(" | ")} |`);
      });
      md.push("");
      if (legend.length > 0) {
        md.push(`Legend: a dash with a letter means ${NOT_APPLICABLE_LABEL}; ${legend.map((e) => `"-[${e.marker}]": ${e.reason}`).join("; ")}; "n/a": ${UNKNOWN_LABEL}.`);
        md.push("");
      }
      md.push(note);
      md.push("");
    };
    if (hub.perpOi.length > 0)
      oiTable(
        "Perp DEXes",
        hub.perpOi,
        ["perp-volume-oi-ratio"],
        "Open interest and 24h volume as each venue's own API reports them, through the perp cohort harness, the same figures the perps hub shows. Turnover is bench 271's ratio of 24-hour averages of those two gauges, so it will not divide exactly into the two columns beside it, which are the latest read. Centralised venues are out; Polymarket and Kalshi sit in the prediction-market table.",
      );
    if (hub.pmOi.length > 0)
      oiTable(
        "Prediction markets",
        hub.pmOi,
        ["pm-open-interest"],
        "Open interest, 24h volume and turnover all from bench 277, so turnover is this table's volume over this table's open interest.",
      );
    reading(CAPITAL_READING.openInterest);
  }
  if (hub.protocols.length > 0) {
    md.push(`## Divergences this month: fees up, token down, price to fees under the category median`);
    md.push("");
    if (hub.divergences.length === 0) {
      md.push(
        `No token clears all four conditions today: 30-day fees up more than ${SIGNAL_FEE_GROWTH_MIN_PCT}% against the prior 30 days, the token down more than ${SIGNAL_PRICE_MOVE_MIN_PCT}% over the same days, price to fees under the category median, and at least ${SIGNAL_MIN_CATEGORY_MEMBERS} ranked protocols in the category.`,
      );
    } else {
      md.push(`| Token | Category | Fees MoM | Token 30d | P/F vs median | Reading |`);
      md.push(`|---|---|---|---|---|---|`);
      for (const p of hub.divergences) {
        md.push(`| ${p.name} | ${p.category || "n/a"} | ${capPct(p.feeGrowth30dPct, 0)} | ${capPct(p.priceChange30dPct, 0)} | ${capX(p.pf)} vs ${capX(p.categoryMedianPf)} (${capX(p.pfVsCategory)} of the median) | ${signalRowNote(p) ?? ""} |`);
      }
      md.push("");
      md.push(
        `Four conditions at once, the five with the largest fee growth: fees up more than ${SIGNAL_FEE_GROWTH_MIN_PCT}% against the prior 30 days, the token down more than ${SIGNAL_PRICE_MOVE_MIN_PCT}% over the same days, price to fees under the category median, and at least ${SIGNAL_MIN_CATEGORY_MEMBERS} ranked protocols in the category. A screen for further reading, not a signal to act on.`,
      );
    }
    md.push("");
    // What each signal implies, what would falsify it, what to check next:
    // the same words the page prints under the divergence table.
    for (const k of ["fees-up-token-down", "fees-down-token-up"] as SignalKind[]) {
      const n = hub.protocols.filter((p) => p.signal === k).length;
      md.push(`### ${SIGNAL_READING[k].title} (${n} ${n === 1 ? "token" : "tokens"} today)`);
      md.push("");
      md.push(`- What it means. ${SIGNAL_READING[k].means}`);
      md.push(`- What would falsify it. ${SIGNAL_READING[k].falsifies}`);
      md.push(`- What to check next. ${SIGNAL_READING[k].next}`);
      md.push("");
    }
    md.push(`## Tokens by price to fees (market cap over annualized 30-day fees)`);
    md.push("");
    // Same rule as the table: the four columns the valuation harness adds appear once a row carries a value.
    const hasPs = columnIsWorthShowing(hub.protocols, (p) => p.ps);
    const hasSupply = columnIsWorthShowing(hub.protocols, (p) => p.supplyChange30dPct);
    const hasTvl = columnIsWorthShowing(hub.protocols, (p) => p.tvl);
    const hasRevenue = columnIsWorthShowing(hub.protocols, (p) => p.revenue30d);
    const extra = [
      ...(hasPs ? ["P/S"] : []),
      ...(hasSupply ? ["Supply 30d"] : []),
      ...(hasTvl ? ["TVL"] : []),
      ...(hasRevenue ? ["Revenue 30d"] : []),
    ];
    const protocolLegend = naLegend(hub.protocols.map((p) => p.pfVsCategoryNaReason));
    md.push(`| # | Token | Category | P/F | FDV/F | Float | Fees MoM | Token 30d | vs category median |${extra.map((h) => ` ${h} |`).join("")}`);
    md.push(`|---|---|---|---|---|---|---|---|---|${extra.map(() => "---|").join("")}`);
    hub.protocols.forEach((p, i) => {
      const flag = p.signal === "fees-up-token-down" ? " (fees up, token down)" : p.signal === "fees-down-token-up" ? " (fees down, token up)" : "";
      const tail = [
        ...(hasPs ? [capX(p.ps)] : []),
        ...(hasSupply ? [capPct(p.supplyChange30dPct)] : []),
        ...(hasTvl ? [capUsd(p.tvl)] : []),
        ...(hasRevenue ? [p.revenue30d != null && p.revenueIncomplete ? `${capUsd(p.revenue30d)}*` : capUsd(p.revenue30d)] : []),
      ];
      // A category under the floor has no usable median: the cell carries the
      // reason, not a ratio against one or two protocols.
      const vsCategory = p.pfVsCategoryNaReason ? `-[${naMarker(protocolLegend, p.pfVsCategoryNaReason)}]` : `${capX(p.pfVsCategory)}${flag}`;
      md.push(
        `| ${i + 1} | ${p.name} | ${p.category || "n/a"} | ${capX(p.pf)} | ${capX(p.pfFdv)} | ${p.floatPct != null ? p.floatPct.toFixed(0) + "%" : "n/a"} | ${capPct(p.feeGrowth30dPct, 0)} | ${capPct(p.priceChange30dPct, 0)} | ${vsCategory} |${tail.map((t) => ` ${t} |`).join("")}`,
      );
    });
    md.push("");
    if (hasRevenue && hub.protocols.some((p) => p.revenue30d != null && p.revenueIncomplete)) {
      md.push(`Legend: "*" after a revenue figure: the total is knowably short (a revenue adapter reports nothing this month), so it covers part of the protocol and no P/S is built on it.`);
      md.push("");
    }
    if (protocolLegend.length > 0) {
      md.push(`Legend: a dash with a letter means ${NOT_APPLICABLE_LABEL}; ${protocolLegend.map((e) => `"-[${e.marker}]": ${e.reason}`).join("; ")}.`);
      md.push("");
    }
    reading(CAPITAL_READING.tokens);
  }
  if (hub.perps.length > 0) {
    md.push(`## Perp DEX tokens: P/F, P/S, FDV, float, open interest`);
    md.push("");
    md.push(`| # | Venue | P/F | P/S | FDV/F | Market cap | FDV | Float | Open interest | Fees 30d | Revenue 30d |`);
    md.push(`|---|---|---|---|---|---|---|---|---|---|---|`);
    hub.perps.forEach((p, i) => {
      md.push(
        `| ${i + 1} | ${p.name} | ${capX(p.pf)} | ${capX(p.ps)} | ${capX(p.pfFdv)} | ${capUsd(p.mcap)} | ${capUsd(p.fdv)} | ${p.floatPct != null ? p.floatPct.toFixed(0) + "%" : "n/a"} | ${capUsd(p.oi)} | ${capUsd(p.fees30d)} | ${capUsd(p.rev30d)} |`,
      );
    });
    md.push("");
    reading(CAPITAL_READING.perps);
  }
  md.push(`Sources: DeFiLlama (fees, revenue, TVL, DEX volume, stablecoins), L2Beat (value secured), CoinGecko (market data), Polymarket and Kalshi (open interest). Not measured: token unlock schedules, bridge volumes beyond what OpenChainBench reads itself.`);
  return md.join("\n");
}

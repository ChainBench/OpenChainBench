import Link from "next/link";
import { fetchPerpByAssetMatrix, fetchPerpCohort, NOTIONAL_NOT_COMPARABLE, perpVolumeLead, perpVolumeRanking } from "@/lib/perp-stats";
import { PerpHubTabs } from "@/components/perp-hub-tabs";
import { PerpSummaryCard } from "@/components/perp-summary-card";
import { PerpFundingArbLink } from "@/components/perp-funding-arb-link";
import { PerpScreenLink } from "@/components/perp-screen-link";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd, buildFaqPageJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import { perpProductSlug } from "@/lib/perp-product-slug";
import { buildCitationMeta, CREATOR_PUBLISHER, DATASET_LICENSE } from "@/lib/dataset-jsonld";
import { AnswersForBench } from "@/components/answers-for-bench";
import { perpHeadToHead } from "@/lib/perp-head-to-head";
import { getReportsByCategory } from "@/lib/reports/loader";

/**
 * Hub landing page for the perpetual DEX cohort. SSR'd against the
 * `perp_venue_*` gauges exposed by the cross-venue perp cohort harness
 * plus the existing perp bench gauges (perp-fees, perp-funding). One
 * server fetch, one client tab swap between DEX venues and by-asset.
 *
 * The page positions OCB as the neutral cross-venue measurement layer
 * for perp DEXes. Volume and open interest sit alongside the measured
 * execution-quality benches OCB already runs, on the same timeline and
 * with the same methodology. Per-venue pages live on /products/<slug>
 * (PerpVenueSection mirrors the PM venue treatment).
 *
 * The hub renders gracefully before the harness goes live: every
 * numeric field is independently nullable, the leaderboard shows a row
 * of dots for missing data, and the JSON-LD ItemList stays valid
 * because it lists venue identities, not metric values.
 */

// Cohort size and leader come from the same cohort the table renders,
// never typed (audit 2026-09-21: "16 perpetual DEXes" against a header
// saying 18 of 19).
function describe(cohort: Awaited<ReturnType<typeof fetchPerpCohort>>): string {
  // Same number as the lede and the H2: tracked venues, not the cohort
  // array length (19 vs 18 on 2026-09-21).
  const n = cohort?.totals.trackedVenues ?? cohort?.venues.length ?? 0;
  const lead = perpVolumeLead(cohort?.venues);
  // 158 characters at most: the SERP truncates beyond that.
  return lead && lead.volume30d != null
    ? `${lead.name} leads ${n} perp DEXes on 30-day volume at ${fmtUSD(lead.volume30d)}. Volume, open interest, fees, all-in cost and funding, measured live, sources public.`
    : `Live volume, open interest, fees, all-in cost and funding rate${n ? ` across ${n} perp DEXes` : ""}, reproducible methodology, sources public.`;
}

export async function generateMetadata(): Promise<import("next").Metadata> {
  const cohort = await fetchPerpCohort();
  const title = `Perp DEX leaderboard ${new Date().getUTCFullYear()}: volume, OI, fees, funding, live`;
  return {
    ...pageMetadata({ path: "/perps", title, description: describe(cohort) }),
    other: buildCitationMeta({
      title,
      url: `${SITE.url}/perps`,
      asOfIso: cohort ? new Date(cohort.asOf * 1000).toISOString() : null,
      jsonUrl: `${SITE.url}/api/stat/perp-volume-share`,
    }),
  };
}

export const revalidate = 3600;

type PerpCohort = NonNullable<Awaited<ReturnType<typeof fetchPerpCohort>>>;
type PerpVenue = PerpCohort["venues"][number];
type HubFaq = { q: string; a: string }[];

const TEAL_PILL =
  "inline-flex items-center gap-1.5 rounded-full border border-teal-500/30 bg-teal-500/10 px-3 py-1 hover:bg-teal-500/15";
const PLAIN_PILL =
  "inline-flex items-center gap-1.5 rounded-full border border-ink/10 px-3 py-1 hover:bg-ink/5";

const HUB_BACKGROUND = {
  background:
    "linear-gradient(180deg, rgba(20,184,166,0.05), rgba(20,184,166,0) 320px)",
};

const ANSWER_BENCHES = [
  "perp-fees",
  "perp-execution-quality",
  "perp-cost-slope",
  "perp-funding",
  "perp-funding-stability",
  "perp-volume-share",
  "perp-daily-volume",
  "perp-amm-volume-share",
  "perp-active-markets",
  "perp-asset-breadth",
  "perp-liq-rate",
  "perp-mark-price-lag",
  "perp-capital-efficiency",
  "perp-protocol-longevity",
  "perp-pe-ratio",
  "perp-pf-ratio",
  "perp-volume-oi-ratio",
  "perp-funding-cost-30d",
];

function measuredVenues(cohort: PerpCohort | null): PerpVenue[] {
  // Measured rows only: the CEX reference (venue-reported) sits behind the
  // selector and never leads the hub's own sentences.
  // Sorted by 30-day volume, like the Markdown view and the table: the
  // snapshot keeps registry order, which always put Hyperliquid first.
  return (cohort?.venues.filter((v) => v.venueType !== "cex") ?? [])
    .slice()
    .sort((a, b) => (b.volume30d ?? -1) - (a.volume30d ?? -1) || a.name.localeCompare(b.name));
}

function hubFaq(
  cohort: PerpCohort | null,
  volumeRanking: ReturnType<typeof perpVolumeRanking>,
  rankedOnVolume: number,
  asOfLabel: string | null,
): HubFaq {
  if (!cohort) return [];
  const lead = volumeRanking[0] ?? null;
  // From the same eligible ranking as `lead`, or the two sentences would name
  // the same venue: Papertrade is measured[0] and Hyperliquid measured[1].
  const second = volumeRanking[1] ?? null;
  return [
    {
      q: "Which perp DEX has the most volume right now?",
      a: lead && lead.volume30d != null
        ? `${lead.name}, with ${fmtUSD(lead.volume30d)} of 30-day notional${second && second.volume30d != null ? `, ahead of ${second.name} at ${fmtUSD(second.volume30d)}` : ""}. The table below ranks ${rankedOnVolume} venues by 30-day volume as of ${asOfLabel}.`
        : "The leaderboard below ranks every tracked venue by 30-day volume, read from each venue's public API.",
    },
    {
      q: "Where do the volume and open interest numbers come from?",
      a: "From each venue's own public API (Hyperliquid info endpoint, Lighter, Aster, Paradex, Ondo Perps and the others), polled every 5 minutes by the perp-cohort-stats harness, normalized to USD and UTC days. 30-day volume is derived from the 24-hour series when a venue publishes no 30-day figure.",
    },
    {
      q: "What does the all-in fee column measure?",
      a: "The perp-fees benchmark: taker fee plus half spread plus price impact to open a $1,000 ETH long, walked against each venue's live order book every 5 minutes, averaged over 24 hours. Larger tiers ($100k, $1M) are on the bench page.",
    },
    {
      q: "Can I cite these numbers?",
      a: "Yes. Every figure is reproducible from public sources, released under CC BY 4.0, and each bench page exposes a machine-readable /api/stat endpoint with the same values and timestamp.",
    },
  ];
}

function hubBreadcrumbLd() {
  return {
    "@context": "https://schema.org",
    ...buildBreadcrumbJsonLd([
      { name: "Home", item: SITE.url },
      { name: "Perpetuals", item: `${SITE.url}/perps` },
    ]),
  };
}

// ItemList JSON-LD points at the /products/<slug> page for each
// venue. The GMX cohort row keys as gmx-v2 (matching the bench
// harness label), but the product page lives at /products/gmx, so
// map it here. Keeping this list stable means the SERP card does
// not churn if the harness drops a series momentarily.
// Dataset node for the leaderboard itself: the hub states a dated
// measured claim and had no citable record (audit 2026-09-22).
function hubDatasetLd(cohort: PerpCohort) {
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "@id": `${SITE.url}/perps#dataset`,
    name: "Perp DEX leaderboard: 30-day volume, open interest, all-in cost and funding per venue",
    description: `Cross-venue perpetual DEX measurements by OpenChainBench: 30-day volume, open interest, fees, all-in opening cost and 24h funding for ${cohort.totals.trackedVenues} tracked venues, from public APIs and the perp-fees and perp-funding benchmarks.`,
    url: `${SITE.url}/perps`,
    license: DATASET_LICENSE,
    creator: CREATOR_PUBLISHER,
    publisher: CREATOR_PUBLISHER,
    isAccessibleForFree: true,
    dateModified: new Date(cohort.asOf * 1000).toISOString(),
    distribution: [
      {
        "@type": "DataDownload",
        encodingFormat: "application/json",
        contentUrl: `${SITE.url}/api/stat/perp-volume-share`,
      },
    ],
    variableMeasured: [
      { "@type": "PropertyValue", name: "Volume 30d", unitText: "USD" },
      { "@type": "PropertyValue", name: "Open interest", unitText: "USD" },
      { "@type": "PropertyValue", name: "All-in cost, $1k ETH long", unitText: "bps" },
      { "@type": "PropertyValue", name: "Funding, 24h ETH hold", unitText: "bps" },
    ],
  };
}

function hubItemListLd(measured: PerpVenue[]) {
  // Same exclusion as the table and the lede: this list is published as
  // structured data, so a venue at position 1 here is a machine-readable
  // ranking claim, and it named the venue the page's own headline does not.
  const top15 = measured
    .filter((v) => !NOTIONAL_NOT_COMPARABLE.has(v.slug))
    .slice(0, 15);
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Perpetual DEXes tracked by OpenChainBench",
    description:
      "Perpetual DEX venues tracked by OpenChainBench, with cross-venue measurements of volume, open interest, fees, all-in cost and funding rate.",
    numberOfItems: top15.length,
    itemListElement: top15.map((r, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: r.name,
      url: `${SITE.url}/products/${perpProductSlug(r.slug)}`,
    })),
  };
}

function JsonLdScript({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: safeJsonLd(data) }}
    />
  );
}

function HubJsonLd({
  cohort,
  measured,
  faq,
}: {
  cohort: PerpCohort | null;
  measured: PerpVenue[];
  faq: HubFaq;
}) {
  const faqLd = buildFaqPageJsonLd(faq, `${SITE.url}/perps`, null, "Perp DEX leaderboard: frequently asked questions");
  return (
    <>
      <JsonLdScript data={hubBreadcrumbLd()} />
      {cohort && <JsonLdScript data={hubDatasetLd(cohort)} />}
      {cohort && <JsonLdScript data={hubItemListLd(measured)} />}

      {faqLd && <JsonLdScript data={faqLd} />}
    </>
  );
}

function HubPill({
  href,
  tag,
  label,
  className = TEAL_PILL,
}: {
  href: string;
  tag: string;
  label: string;
  className?: string;
}) {
  return (
    <Link href={href} className={className}>
      <span
        className="label-mono text-ink-faint text-[10px]"
        style={{ fontFamily: "var(--font-mono, monospace)" }}
      >
        {tag}
      </span>
      <span className="text-ink">{label}</span>
    </Link>
  );
}

const HEADER_BENCHES = [
  "perp-fees",
  "perp-funding",
  "perp-volume-share",
  "perp-daily-volume",
  "perp-funding-stability",
  "perp-volume-oi-ratio",
  "perp-funding-cost-30d",
];

function HubLinks() {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
      {HEADER_BENCHES.map((b) => (
        <HubPill key={b} href={`/benchmarks/${b}`} tag="Bench" label={b} />
      ))}
      {["eth", "btc", "sol"].map((asset) => (
        <HubPill
          key={asset}
          href={`/perps/${asset}`}
          tag="By asset"
          label={`${asset.toUpperCase()} perps`}
          className={PLAIN_PILL}
        />
      ))}
      <HubPill href="/fee-compare" tag="Tool" label="Compare fees for a trade size" />
      <PerpFundingArbLink />
      <PerpScreenLink href="/perps/oi-skew">
        Open interest skew on pool venues
      </PerpScreenLink>
      <PerpScreenLink href="/perps/markets">
        Every perp symbol across venues
      </PerpScreenLink>
      <HubPill href="/perps/leaderboard" tag="Leaderboard" label="Perp trader PnL leaderboard" />
      <HubPill href="/hyperliquid" tag="Hub" label="Hyperliquid" />
      <HubPill href="/gains" tag="Hub" label="Gains Network stats" />
      <Link
        href="/methodology"
        className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 px-3 py-1 text-ink-soft hover:text-ink"
      >
        How OpenChainBench measures
      </Link>
    </div>
  );
}

function HubHeader({
  leadSentence,
  asOfLabel,
  asOfIso,
}: {
  leadSentence: string;
  asOfLabel: string | null;
  asOfIso: string | null;
}) {
  return (
    <header className="mb-8">
      <p className="label-mono text-teal-600 mb-2">Perpetuals</p>
      <h1 className="display text-4xl sm:text-5xl text-ink">
        Perp DEX leaderboard, measured live.
      </h1>
      <p className="mt-4 max-w-2xl text-base sm:text-lg text-ink-soft leading-snug">
        {leadSentence} DefiLlama style ranking columns paired with the live
        execution quality benches OCB already runs: fees, all-in cost, funding,
        mark price, liquidations, longevity.
      </p>
      {asOfLabel && asOfIso && (
        <p className="mt-2 text-xs text-ink-muted">
          Data as of <time dateTime={asOfIso}>{asOfLabel}</time>, refreshed every minute.
        </p>
      )}
      <HubLinks />
    </header>
  );
}

function CohortSummary({
  cohort,
  measuredCount,
}: {
  cohort: PerpCohort;
  measuredCount: number;
}) {
  return (
    <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
      <PerpSummaryCard
        label="Tracked venues"
        value={
          cohort.totals.trackedVenues > 0
            ? `${cohort.totals.trackedVenues} of ${measuredCount}`
            : `0 of ${measuredCount}`
        }
        accent="#14b8a6"
        tip="Venues with at least a 30 day volume sample in the current cohort run."
      />
      <PerpSummaryCard
        label="Cohort volume 30d"
        value={fmtUSD(cohort.totals.cohortVolume30d)}
        tip="Sum of 30 day notional traded across every venue with a live sample."
      />
      <PerpSummaryCard
        label="Cohort open interest"
        value={fmtUSD(cohort.totals.cohortOpenInterest)}
        tip="Sum of outstanding position notional across every venue with a live sample."
      />
      <PerpSummaryCard
        label="Avg funding ETH 24h"
        value={fmtBpsSigned(cohort.totals.avgFunding24hEth)}
        tip="Cohort average of the 24 hour normalized funding cost on ETH (bench perp-funding). Negative means longs are paid to hold."
      />
    </section>
  );
}

function CohortLeaderboard({
  cohort,
  byAsset,
  measuredCount,
  rankedOnVolume,
}: {
  cohort: PerpCohort;
  byAsset: Awaited<ReturnType<typeof fetchPerpByAssetMatrix>>;
  measuredCount: number;
  rankedOnVolume: number;
}) {
  return (
    <>
      <h2 className="display text-xl sm:text-2xl text-ink mb-3">
        Leaderboard: {rankedOnVolume} venues by 30-day volume
      </h2>
      <CohortSummary cohort={cohort} measuredCount={measuredCount} />

      <PerpHubTabs cohort={cohort} byAsset={byAsset} />

      <p className="mt-4 text-[11px] text-ink-faint italic">
        A blank cell (…) is a figure the venue publishes through no public endpoint, or a bench that does not cover the venue yet: the 30-day fee column needs a DefiLlama fee adapter (12 venues), the all-in column the perp-fees bench (18 venues) and the slippage column its order-book walk (the 16 with a book), funding a native or aggregator feed (23 venues). Volume-only rows (Backpack, Orderly, SynFutures, KiloEx) come from CoinGecko listings and have no OI or market count to show.
      </p>
      <p className="mt-4 text-[11px] text-ink-faint italic">
        Sources: live cohort harness perp-cohort-stats (volume, OI,
        fees, active markets, top market). perp-fees bench (007) for
        the all-in cost column. perp-funding bench (036) for the
        funding column. All gauges scraped from the public OCB Prom,
        refresh interval 60s. Click a venue row to open its
        dedicated product page. To see what one trade of your size
        costs on any two venues, use the{" "}
        <Link href="/fee-compare" className="underline">
          fee comparison tool
        </Link>
        .
      </p>
    </>
  );
}

function CohortUnavailable() {
  return (
    <p className="text-sm text-ink-faint italic">
      Cohort data is temporarily unavailable. The bench pages are
      still live at{" "}
      <Link href="/benchmarks/perp-fees" className="underline">
        /benchmarks/perp-fees
      </Link>{" "}
      and{" "}
      <Link href="/benchmarks/perp-funding" className="underline">
        /benchmarks/perp-funding
      </Link>
      .
    </p>
  );
}

function ReportsSection({ reports }: { reports: ReturnType<typeof getReportsByCategory> }) {
  if (reports.length === 0) return null;
  return (
    <section className="mt-12 max-w-3xl">
      <h2 className="display text-xl sm:text-2xl text-ink mb-3">Reports</h2>
      <p className="text-sm text-ink-soft mb-3">
        Long-form analysis built on the boards above, each stating its
        measurement window and linking the data behind every figure.
      </p>
      <ul className="space-y-3 text-sm">
        {reports.map((r) => (
          <li key={r.slug}>
            <Link
              href={`/reports/perps/${r.slug}`}
              className="text-ink underline underline-offset-2 hover:text-teal-700"
            >
              {r.title}
            </Link>
            <span className="text-ink-faint">, {r.period}</span>
            <p className="text-ink-soft mt-1">{r.summary}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HeadToHeadSection({ pairs }: { pairs: Awaited<ReturnType<typeof perpHeadToHead>> }) {
  if (pairs.length === 0) return null;
  return (
    <section className="mt-12 max-w-3xl">
      <h2 className="display text-xl sm:text-2xl text-ink mb-3">Head to head</h2>
      <p className="text-sm text-ink-soft mb-3">
        The venue pairs with the most live benchmarks in common, each on
        its own comparison page: fees, volume, funding, open interest and
        slippage side by side.
      </p>
      <ul className="grid gap-2 sm:grid-cols-2 text-sm">
        {pairs.map((h) => (
          <li key={h.slug}>
            <Link href={`/compare/${h.slug}`} className="text-ink underline underline-offset-2 hover:text-teal-700">
              {h.aName} vs {h.bName}
            </Link>
            <span className="text-ink-faint">, {h.count} live {h.count === 1 ? "benchmark" : "benchmarks"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function FaqSection({ faq }: { faq: HubFaq }) {
  if (faq.length === 0) return null;
  return (
    <section className="mt-12 max-w-3xl">
      <h2 className="display text-xl sm:text-2xl text-ink mb-4">Frequently asked</h2>
      <dl className="space-y-4">
        {faq.map((f) => (
          <div key={f.q}>
            <dt className="font-medium text-ink">{f.q}</dt>
            <dd className="mt-1 text-sm text-ink-soft leading-relaxed">{f.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function HubFooter() {
  return (
    <footer className="mt-16 pt-6 border-t border-ink/10 text-[12px] text-ink-soft leading-relaxed">
      <h2 className="label-mono text-ink-faint mb-2">How OpenChainBench measures</h2>
      <p>
        Venue rows aggregate the public APIs of each platform,
        normalized to USD and UTC days. All-in fee is the perp-fees
        bench (taker fee plus half-spread plus impact on a $1000 ETH
        10x long, 24h average). Funding is the perp-funding bench
        (normalized to a 24h hold across venues that settle on 1h, 4h
        or 8h intervals). Volume / OI bands are colored to surface
        ratios that diverge from a healthy order-book venue (below
        50x normal, 50 to 200x elevated, above 200x worth a closer
        look).
      </p>
      <p className="mt-3">
        Data and methodology released under{" "}
        <Link
          href="https://creativecommons.org/licenses/by/4.0/"
          className="underline"
          rel="noopener noreferrer"
          target="_blank"
        >
          CC BY 4.0
        </Link>
        . Reuse with attribution to OpenChainBench.
      </p>
    </footer>
  );
}

function hubView(cohort: PerpCohort | null) {
  const measured = measuredVenues(cohort);
  // Not measured[0]: that is whatever posted the largest notional, and on
  // 2026-10-20 it was a two-market venue where every position faces one house
  // LP, claiming twenty times the field's largest monthly volume.
  const volumeRanking = perpVolumeRanking(cohort?.venues);
  const lead = volumeRanking[0] ?? null;
  // The count ranked ON VOLUME, not the coverage count: this sentence is
  // about 30-day volume, and one venue is measured but excluded from it.
  const rankedOnVolume = cohort?.totals.volumeRankedVenues ?? 0;
  const leadSentence =
    lead && lead.volume30d != null
      ? `${lead.name} leads ${rankedOnVolume} perp DEXes on 30-day volume at ${fmtUSD(lead.volume30d)}; open interest, fees, all-in cost and funding are ranked below.`
      : "";
  const asOfLabel = cohort ? `${new Date(cohort.asOf * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC` : null;
  const asOfIso = cohort ? new Date(cohort.asOf * 1000).toISOString() : null;
  const faq = hubFaq(cohort, volumeRanking, rankedOnVolume, asOfLabel);
  return { measured, rankedOnVolume, leadSentence, asOfLabel, asOfIso, faq };
}

export default async function PerpsHubPage() {
  // Fetch cohort + per-asset matrix in parallel so the by-asset tab is
  // hydrated on first paint, no second round-trip when the user flips
  // the pill. Both helpers are wrapped in unstable_cache so concurrent
  // requests collapse onto the same Prom roundtrip.
  const [cohort, byAsset, headToHead] = await Promise.all([
    fetchPerpCohort(),
    fetchPerpByAssetMatrix(),
    perpHeadToHead().catch(() => []),
  ]);

  // Research about perps, discoverable from the perps hub rather than only
  // from the reports archive. Same loader as the index and the sitemap, so
  // a draft never appears.
  const perpReports = getReportsByCategory("perps").filter((r) => !r.draft);

  const { measured, rankedOnVolume, leadSentence, asOfLabel, asOfIso, faq } = hubView(cohort);

  return (
    <article
      className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 sm:py-16"
      style={HUB_BACKGROUND}
    >
      <HubJsonLd cohort={cohort} measured={measured} faq={faq} />
      <HubHeader leadSentence={leadSentence} asOfLabel={asOfLabel} asOfIso={asOfIso} />

      {cohort ? (
        <CohortLeaderboard
          cohort={cohort}
          byAsset={byAsset}
          measuredCount={measured.length}
          rankedOnVolume={rankedOnVolume}
        />
      ) : (
        <CohortUnavailable />
      )}

      <ReportsSection reports={perpReports} />
      <HeadToHeadSection pairs={headToHead} />
      <FaqSection faq={faq} />

      <AnswersForBench
        benchSlugs={ANSWER_BENCHES}
        heading="Questions these benchmarks answer"
      />

      <HubFooter />
    </article>
  );
}

function fmtUSD(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "...";
  if (v === 0) return "$0";
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function fmtBpsSigned(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "...";
  const sign = v > 0 ? "+" : "";
  if (Math.abs(v) >= 100) return `${sign}${v.toFixed(0)} bps`;
  return `${sign}${v.toFixed(1)} bps`;
}

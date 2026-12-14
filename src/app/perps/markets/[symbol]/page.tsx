import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import { buildCitationMeta, CREATOR_PUBLISHER, DATASET_LICENSE } from "@/lib/dataset-jsonld";
import { fmtAsOfUtc, fmtSignedPct, fmtUnit } from "@/lib/format";
import { perpAssetBySlug } from "@/lib/perp-asset-pages";
import { fetchPerpMarketLookup, type PerpMarketLookup } from "@/lib/perp-markets-explorer";
import type { ScreenRead } from "@/lib/perp-screen-read";
import { isIndexedMarket, type MarketDetail, type MarketSummary } from "@/lib/perp-screens/markets";
import { perpMarketHref } from "@/lib/perp-screens/market-href";
import { perpVenueNames } from "@/lib/perp-venue-name";
import { PerpSummaryCard } from "@/components/perp-summary-card";
import { PerpScreenLink } from "@/components/perp-screen-link";
import { PerpMarketVenuesTable } from "@/components/perp-market-venues-table";
import { PERP_SCREEN_LEDE, PERP_SCREEN_NOTICE } from "@/components/perp-screen-styles";

export const revalidate = 300;

export function generateStaticParams(): { symbol: string }[] {
  return [];
}

type Params = { params: Promise<{ symbol: string }> };

type ListedMarket = Extract<PerpMarketLookup, { state: "listed" }>;

async function resolveMarket(segment: string): Promise<ListedMarket> {
  const page = await fetchPerpMarketLookup(segment);
  if (page.state === "alias") permanentRedirect(perpMarketHref(page.slug));
  if (page.state === "unlisted") notFound();
  return page;
}

function detailOf(read: ScreenRead<MarketDetail>): MarketDetail | null {
  return read.state === "live" || read.state === "delayed" ? read.screen : null;
}

function summaryLine(s: MarketSummary): string {
  const parts = [
    `${s.symbol} perpetuals on ${s.venues.length} venues`,
    `(${s.cexCount} CEX, ${s.dexCount} DEX).`,
  ];
  if (s.openInterest) {
    parts.push(`Open interest ${fmtUnit(s.openInterest.usd, "usd")}.`);
  }
  if (s.funding) {
    const { low8hPct, high8hPct } = s.funding;
    parts.push(
      `Funding ${fmtSignedPct(low8hPct)} to ${fmtSignedPct(high8hPct)} per 8h.`,
    );
  }
  return parts.join(" ");
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const listed = await resolveMarket((await params).symbol);
  const detail = detailOf(listed.detail);
  const summary = detail?.summary ?? listed.summary;
  const path = perpMarketHref(summary.slug);
  const title = `${summary.symbol} perp on every venue: open interest, funding, spread`;
  return {
    ...pageMetadata({ path, title, description: summaryLine(summary) }),
    robots: { index: detail !== null && isIndexedMarket(summary), follow: true },
    other: buildCitationMeta({
      title,
      url: `${SITE.url}${path}`,
      asOfIso: detail?.snapshotAt ?? null,
    }),
  };
}

function marketJsonLd(summary: MarketSummary, detail: MarketDetail | null) {
  const url = `${SITE.url}${perpMarketHref(summary.slug)}`;
  const { symbol } = summary;
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: "Home", item: SITE.url },
    { name: "Perp DEX leaderboard", item: `${SITE.url}/perps` },
    { name: "Markets explorer", item: `${SITE.url}/perps/markets` },
    { name: symbol, item: url },
  ]);
  if (!detail) return { "@context": "https://schema.org", "@graph": [breadcrumb] };
  const dataset = {
    "@type": "Dataset",
    "@id": `${url}#dataset`,
    name: `${symbol} perpetuals across venues`,
    description: summaryLine(detail.summary),
    url,
    license: DATASET_LICENSE,
    creator: CREATOR_PUBLISHER,
    publisher: CREATOR_PUBLISHER,
    isAccessibleForFree: true,
    dateModified: detail.snapshotAt,
  };
  return { "@context": "https://schema.org", "@graph": [breadcrumb, dataset] };
}

type CoveredTotal = MarketSummary["openInterest"];

function usdTotal(total: CoveredTotal): string {
  return total ? fmtUnit(total.usd, "usd") : "not published";
}

function coverageTip(total: CoveredTotal, listed: number) {
  if (!total || total.venueCount === listed) return undefined;
  return `Summed over ${total.venueCount} of ${listed} venues; the others publish none.`;
}

function KpiStrip({ summary: s }: { summary: MarketSummary }) {
  const listed = s.venues.length;
  const funding = s.funding
    ? `${fmtSignedPct(s.funding.low8hPct)} to ${fmtSignedPct(s.funding.high8hPct)}`
    : "no funding venue";
  return (
    <section aria-label="Summary" className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
      <PerpSummaryCard
        label="Venues"
        value={String(listed)}
        tip={`${s.cexCount} CEX and ${s.dexCount} DEX read fresh.`}
      />
      <PerpSummaryCard
        label="Open interest, one side"
        value={usdTotal(s.openInterest)}
        tip={coverageTip(s.openInterest, listed)}
      />
      <PerpSummaryCard
        label="Volume 24h"
        value={usdTotal(s.volume24h)}
        tip={coverageTip(s.volume24h, listed)}
      />
      <PerpSummaryCard
        label="Funding 8h, low to high"
        value={funding}
        tip="Funding venues only; pool venues quote a rate per side in the table."
      />
    </section>
  );
}

function Unavailable({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-sm text-ink-faint italic">
      {children} Every symbol is listed on the{" "}
      <Link href="/perps/markets" className="underline">
        markets explorer
      </Link>
      .
    </p>
  );
}

function MarketBody({ symbol, read }: { symbol: string; read: ScreenRead<MarketDetail> }) {
  switch (read.state) {
    case "missing":
      return (
        <Unavailable>
          No per-venue snapshot for {symbol} could be read in the last 10
          minutes.
        </Unavailable>
      );
    case "error":
      return (
        <Unavailable>
          The per-venue snapshot for {symbol} could not be read.
        </Unavailable>
      );
    case "live":
    case "delayed":
      return <MarketTable detail={read.screen} delayed={read.state === "delayed"} />;
  }
}

function MarketTable({ detail, delayed }: { detail: MarketDetail; delayed: boolean }) {
  const stale = detail.markets.filter((m) => m.stale).length;
  return (
    <>
      <KpiStrip summary={detail.summary} />
      {delayed && (
        <div className={PERP_SCREEN_NOTICE}>
          <p className="font-medium text-ink">
            Delayed: this is the last snapshot that could be read, more than
            10 minutes old. Prices, open interest and funding may have moved
            since.
          </p>
        </div>
      )}
      {stale > 0 && (
        <p className="mb-4 text-sm text-ink-soft">
          {stale} {stale === 1 ? "row comes" : "rows come"} from a venue whose
          last read is too old. They are shown for reference and left out of
          the totals above.
        </p>
      )}
      <PerpMarketVenuesTable
        detail={detail}
        venueNames={perpVenueNames(detail.venues)}
      />
    </>
  );
}

function MarketHeader({
  summary,
  read,
}: {
  summary: MarketSummary;
  read: ScreenRead<MarketDetail>;
}) {
  const { symbol, slug } = summary;
  const detail = detailOf(read);
  const asOf = detail ? fmtAsOfUtc(detail.snapshotAt) : null;
  const curated = perpAssetBySlug(slug);
  return (
    <header className="mb-8">
      <p className="label-mono text-teal-600 mb-2">Perp market</p>
      <h1 className="display text-4xl sm:text-5xl text-ink">
        {symbol} perpetuals on every venue
      </h1>
      <p className={PERP_SCREEN_LEDE}>
        Each venue market listing {symbol}: mark price, top of book, open
        interest, 24h volume, and funding normalised to 8 hours, or the
        holding rate each side pays on a pool venue. Prices are per {symbol}.
      </p>
      {detail && asOf && (
        <p className="mt-2 text-xs text-ink-muted">
          {read.state === "delayed" ? "Delayed: data from" : "Snapshot of"}{" "}
          <time dateTime={detail.snapshotAt}>{asOf}</time>.
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
        {curated && (
          <PerpScreenLink href={`/perps/${curated.slug}`} tag="By asset">
            {curated.asset} perps: cost to trade and hold
          </PerpScreenLink>
        )}
        <PerpScreenLink href="/perps/markets">
          Every perp symbol across venues
        </PerpScreenLink>
        <PerpScreenLink href="/perps/funding-arb">
          Funding arbitrage across venues
        </PerpScreenLink>
      </div>
    </header>
  );
}

export default async function PerpMarketPage({ params }: Params) {
  const { summary, detail: read } = await resolveMarket((await params).symbol);
  const jsonLd = marketJsonLd(summary, detailOf(read));

  return (
    <article className="mx-auto max-w-[1400px] px-4 sm:px-6 py-10 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <nav aria-label="Breadcrumb" className="text-[12px] text-ink-faint mb-4">
        <Link href="/perps" className="hover:text-ink">Perp DEX leaderboard</Link>
        <span className="mx-1.5">/</span>
        <Link href="/perps/markets" className="hover:text-ink">Markets explorer</Link>
        <span className="mx-1.5">/</span>
        <span className="text-ink-soft">{summary.symbol}</span>
      </nav>
      <MarketHeader summary={summary} read={read} />

      <MarketBody symbol={summary.symbol} read={read} />

      <p className="mt-8 max-w-3xl text-sm text-ink-soft leading-relaxed">
        Open interest counts one side. A pool venue shows longs and shorts
        apart; its total counts half of the two. A venue that publishes no
        open interest or volume is left out of that total, never counted as
        zero. How every column is built is on the{" "}
        <Link href="/perps/markets#method" className="underline">
          markets explorer
        </Link>
        .
      </p>
    </article>
  );
}

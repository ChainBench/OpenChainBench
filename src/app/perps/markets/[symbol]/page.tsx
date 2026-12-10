import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import { buildCitationMeta, CREATOR_PUBLISHER, DATASET_LICENSE } from "@/lib/dataset-jsonld";
import { fmtAsOfUtc, fmtSignedPct, fmtUnit } from "@/lib/format";
import { perpAssetBySlug } from "@/lib/perp-asset-pages";
import { fetchPerpMarket, fetchPerpMarketsIndex } from "@/lib/perp-markets-explorer";
import { isIndexedMarket, type MarketDetail, type MarketSummary } from "@/lib/perp-screens/markets";
import { perpMarketHref } from "@/lib/perp-screens/market-href";
import { perpVenueNames } from "@/lib/perp-venue-name";
import { PerpSummaryCard } from "@/components/perp-summary-card";
import { PerpScreenLink } from "@/components/perp-screen-link";
import { PerpMarketVenuesTable } from "@/components/perp-market-venues-table";

export const revalidate = 300;

export function generateStaticParams(): { symbol: string }[] {
  return [];
}

type Params = { params: Promise<{ symbol: string }> };

const LEDE =
  "mt-4 max-w-2xl text-base sm:text-lg text-ink-soft leading-snug";

async function resolveMarket(segment: string) {
  const slug = segment.toLowerCase();
  const detail = await fetchPerpMarket(slug);
  if (detail) return { slug, detail };
  const index = await fetchPerpMarketsIndex();
  if (index && !index.markets.some((m) => m.slug === slug)) notFound();
  return { slug, detail: null };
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
  const { slug, detail } = await resolveMarket((await params).symbol);
  const path = perpMarketHref(slug);
  if (!detail) {
    return {
      ...pageMetadata({
        path,
        title: "Perp market across venues",
        description: "Every venue listing this perp symbol, live.",
      }),
      robots: { index: false, follow: true },
    };
  }
  const { summary } = detail;
  const title = `${summary.symbol} perp on every venue: open interest, funding, spread`;
  return {
    ...pageMetadata({ path, title, description: summaryLine(summary) }),
    robots: { index: isIndexedMarket(summary), follow: true },
    other: buildCitationMeta({
      title,
      url: `${SITE.url}${path}`,
      asOfIso: detail.snapshotAt,
    }),
  };
}

function marketJsonLd(slug: string, detail: MarketDetail | null) {
  const url = `${SITE.url}${perpMarketHref(slug)}`;
  const symbol = detail?.summary.symbol ?? slug.toUpperCase();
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

function MarketBody({ detail }: { detail: MarketDetail | null }) {
  if (!detail) {
    return (
      <p className="text-sm text-ink-faint italic">
        This symbol page is warming up: no recent snapshot has been published
        for it yet. Every symbol is listed on the{" "}
        <Link href="/perps/markets" className="underline">
          markets explorer
        </Link>
        .
      </p>
    );
  }
  const stale = detail.markets.filter((m) => m.stale).length;
  return (
    <>
      <KpiStrip summary={detail.summary} />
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

export default async function PerpMarketPage({ params }: Params) {
  const { slug, detail } = await resolveMarket((await params).symbol);
  const symbol = detail?.summary.symbol ?? slug.toUpperCase();
  const asOf = detail ? fmtAsOfUtc(detail.snapshotAt) : null;
  const curated = perpAssetBySlug(slug);

  return (
    <article className="mx-auto max-w-[1400px] px-4 sm:px-6 py-10 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(marketJsonLd(slug, detail)) }}
      />
      <nav aria-label="Breadcrumb" className="text-[12px] text-ink-faint mb-4">
        <Link href="/perps" className="hover:text-ink">Perp DEX leaderboard</Link>
        <span className="mx-1.5">/</span>
        <Link href="/perps/markets" className="hover:text-ink">Markets explorer</Link>
        <span className="mx-1.5">/</span>
        <span className="text-ink-soft">{symbol}</span>
      </nav>
      <header className="mb-8">
        <p className="label-mono text-teal-600 mb-2">Perp market</p>
        <h1 className="display text-4xl sm:text-5xl text-ink">
          {symbol} perpetuals on every venue
        </h1>
        <p className={LEDE}>
          Each venue market listing {symbol}: mark price, top of book, open
          interest, 24h volume, and funding normalised to 8 hours, or the
          holding rate each side pays on a pool venue. Prices are per {symbol}.
        </p>
        {detail && asOf && (
          <p className="mt-2 text-xs text-ink-muted">
            Snapshot of <time dateTime={detail.snapshotAt}>{asOf}</time>.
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

      <MarketBody detail={detail} />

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

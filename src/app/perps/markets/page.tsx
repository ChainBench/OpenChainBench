import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import { buildCitationMeta, CREATOR_PUBLISHER, DATASET_LICENSE } from "@/lib/dataset-jsonld";
import { fmtAsOfUtc } from "@/lib/format";
import { fetchPerpMarketsIndex } from "@/lib/perp-markets-explorer";
import type { ScreenRead } from "@/lib/perp-screen-read";
import { isIndexedMarket, type MarketsIndex } from "@/lib/perp-screens/markets";
import { perpVenueNames } from "@/lib/perp-venue-name";
import { PerpStaleVenues } from "@/components/perp-stale-venues";
import { PerpSummaryCard } from "@/components/perp-summary-card";
import { PerpScreenLink } from "@/components/perp-screen-link";
import { PerpMarketsTable } from "@/components/perp-markets-table";
import { PerpMarketsMethodology } from "@/components/perp-markets-methodology";
import {
  PERP_SCREEN_FOOTER,
  PERP_SCREEN_LEDE,
  PERP_SCREEN_NOTICE,
} from "@/components/perp-screen-styles";

export const revalidate = 300;

const MARKETS_PATH = "/perps/markets";
const MARKETS_URL = `${SITE.url}${MARKETS_PATH}`;
const MARKETS_TITLE = "Perp markets explorer: every symbol on every venue";

function indexOf(read: ScreenRead<MarketsIndex>): MarketsIndex | null {
  return read.state === "live" || read.state === "delayed" ? read.screen : null;
}

function freshVenues(index: MarketsIndex) {
  return index.venues.filter((v) => !v.stale);
}

function marketsDescription(index: MarketsIndex | null): string {
  if (!index || index.markets.length === 0) {
    return [
      "Every crypto perpetual listed on the venues OpenChainBench reads:",
      "venues per symbol, open interest, 24h volume, funding range and",
      "tightest spread.",
    ].join(" ");
  }
  return [
    `${index.markets.length} crypto perp symbols across`,
    `${freshVenues(index).length} venues, CEX and DEX: open interest,`,
    "24h volume, median mark, funding range normalised to 8h and",
    "tightest spread per symbol.",
  ].join(" ");
}

export async function generateMetadata(): Promise<Metadata> {
  const index = indexOf(await fetchPerpMarketsIndex());
  return {
    ...pageMetadata({
      path: MARKETS_PATH,
      title: MARKETS_TITLE,
      description: marketsDescription(index),
    }),
    other: buildCitationMeta({
      title: MARKETS_TITLE,
      url: MARKETS_URL,
      asOfIso: index?.snapshotAt ?? null,
    }),
  };
}

function marketsJsonLd(index: MarketsIndex | null) {
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: "Home", item: SITE.url },
    { name: "Perp DEX leaderboard", item: `${SITE.url}/perps` },
    { name: "Markets explorer", item: MARKETS_URL },
  ]);
  if (!index || index.markets.length === 0) {
    return { "@context": "https://schema.org", "@graph": [breadcrumb] };
  }
  const dataset = {
    "@type": "Dataset",
    "@id": `${MARKETS_URL}#dataset`,
    name: "Perp markets: every crypto perpetual symbol across venues",
    description: marketsDescription(index),
    url: MARKETS_URL,
    license: DATASET_LICENSE,
    creator: CREATOR_PUBLISHER,
    publisher: CREATOR_PUBLISHER,
    isAccessibleForFree: true,
    dateModified: index.snapshotAt,
    variableMeasured: [
      "Open interest, one side, USD",
      "Volume 24h, USD",
      "Funding rate, 8h equivalent",
      "Bid/ask spread, basis points",
    ].map((name) => ({ "@type": "PropertyValue", name })),
  };
  return { "@context": "https://schema.org", "@graph": [breadcrumb, dataset] };
}

function KpiStrip({
  index,
  delayed,
}: {
  index: MarketsIndex;
  delayed: boolean;
}) {
  const multi = index.markets.filter(isIndexedMarket).length;
  const asOf = fmtAsOfUtc(index.snapshotAt);
  return (
    <section
      aria-label="Summary"
      className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6"
    >
      <PerpSummaryCard
        label="Symbols"
        value={index.markets.length.toLocaleString("en-US")}
        tip="Crypto perp symbols listed on at least one fresh venue."
      />
      <PerpSummaryCard
        label="On two or more venues"
        value={multi.toLocaleString("en-US")}
        tip="Symbols you can compare across venues."
      />
      <PerpSummaryCard
        label="Venues covered"
        value={`${freshVenues(index).length} of ${index.venues.length}`}
        tip="Venues read fresh. A stale venue is left out of every total."
      />
      <PerpSummaryCard
        label={delayed ? "Delayed, data from" : "Snapshot"}
        value={asOf ? asOf.slice(11) : "unknown"}
        tip={asOf ? `Venues read at ${asOf}.` : undefined}
      />
    </section>
  );
}

function ExplorerNotices({
  index,
  delayed,
}: {
  index: MarketsIndex;
  delayed: boolean;
}) {
  const stale = delayed ? [] : index.venues.filter((v) => v.stale);
  if (!delayed && stale.length === 0) return null;
  return (
    <div className={PERP_SCREEN_NOTICE}>
      {delayed && (
        <p className="font-medium text-ink">
          Delayed: this is the last snapshot that could be read, more than
          10 minutes old. Listings, open interest and funding may have moved
          since.
        </p>
      )}
      {stale.length > 0 && <PerpStaleVenues venues={stale} />}
    </div>
  );
}

function Unavailable({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-sm text-ink-faint italic">
      {children} Funding across venues is live on{" "}
      <Link href="/benchmarks/perp-funding" className="underline">
        /benchmarks/perp-funding
      </Link>
      .
    </p>
  );
}

function ExplorerBody({ read }: { read: ScreenRead<MarketsIndex> }) {
  switch (read.state) {
    case "missing":
      return (
        <Unavailable>
          No markets snapshot could be read in the last 10 minutes.
        </Unavailable>
      );
    case "error":
      return <Unavailable>The markets snapshot could not be read.</Unavailable>;
    case "live":
    case "delayed":
      return (
        <ExplorerTable index={read.screen} delayed={read.state === "delayed"} />
      );
  }
}

function ExplorerTable({
  index,
  delayed,
}: {
  index: MarketsIndex;
  delayed: boolean;
}) {
  return (
    <>
      <KpiStrip index={index} delayed={delayed} />
      <ExplorerNotices index={index} delayed={delayed} />
      {index.markets.length > 0 ? (
        <PerpMarketsTable
          markets={index.markets}
          venueNames={perpVenueNames(freshVenues(index))}
        />
      ) : (
        <p className="text-sm text-ink-soft">
          No venue read fresh in this snapshot, so no symbol is listed. The
          explorer fills again on the next successful read, within a minute.
        </p>
      )}
    </>
  );
}

export default async function PerpMarketsPage() {
  const read = await fetchPerpMarketsIndex();
  const index = indexOf(read);
  const asOf = index ? fmtAsOfUtc(index.snapshotAt) : null;

  return (
    <article className="mx-auto max-w-[1400px] px-4 sm:px-6 py-10 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(marketsJsonLd(index)) }}
      />
      <nav aria-label="Breadcrumb" className="text-[12px] text-ink-faint mb-4">
        <Link href="/perps" className="hover:text-ink">
          Perp DEX leaderboard
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-ink-soft">Markets explorer</span>
      </nav>
      <header className="mb-8">
        <p className="label-mono text-teal-600 mb-2">Perpetuals screen</p>
        <h1 className="display text-4xl sm:text-5xl text-ink">
          Every perp symbol, every venue
        </h1>
        <p className={PERP_SCREEN_LEDE}>
          Each crypto perpetual listed on the centralised and on-chain venues
          OpenChainBench reads, one row per symbol: how many venues list it,
          open interest and 24h volume summed across them, the median mark,
          the funding range normalised to 8 hours and the tightest bid/ask
          spread. Open a symbol for every venue&apos;s own figures.
        </p>
        {index && asOf && (
          <p className="mt-2 text-xs text-ink-muted">
            {read.state === "delayed" ? "Delayed: data from" : "Snapshot of"}{" "}
            <time dateTime={index.snapshotAt}>{asOf}</time>.
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
          <PerpScreenLink href="/perps/funding-arb">
            Funding arbitrage across venues
          </PerpScreenLink>
          <PerpScreenLink href="/perps/oi-skew">
            Open interest skew on pool venues
          </PerpScreenLink>
          <PerpScreenLink href="/benchmarks/perp-funding" tag="Bench">
            perp-funding
          </PerpScreenLink>
        </div>
      </header>

      <ExplorerBody read={read} />

      <PerpMarketsMethodology />

      <footer className={PERP_SCREEN_FOOTER}>
        <h2 className="label-mono text-ink-faint mb-2">
          How OpenChainBench measures
        </h2>
        <p>
          Open interest, volume, prices, books and funding come from each
          venue&apos;s public API through the perp-markets harness, one row
          per market, refreshed every minute. Data and methodology released
          under{" "}
          <Link
            href="https://creativecommons.org/licenses/by/4.0/"
            className="underline"
            rel="noopener noreferrer"
            target="_blank"
          >
            CC BY 4.0
          </Link>
          .
        </p>
      </footer>
    </article>
  );
}

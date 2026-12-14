import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import {
  buildCitationMeta,
  CREATOR_PUBLISHER,
  DATASET_LICENSE,
} from "@/lib/dataset-jsonld";
import { fmtAsOfUtc, fmtUnit } from "@/lib/format";
import { perpVenueDisplayName } from "@/lib/perp-venue-name";
import { fetchPerpOiSkew } from "@/lib/perp-oi-skew";
import { screenOf, type ScreenRead } from "@/lib/perp-screen-read";
import { POOL_MIN_SIDE_OI_USD } from "@/lib/perp-screens/funding-arb";
import type { OiSkewScreen } from "@/lib/perp-screens/oi-skew";
import {
  fmtSideShare,
  oiSkewReading,
} from "@/lib/perp-screens/oi-skew-reading";
import { PerpSummaryCard } from "@/components/perp-summary-card";
import { PerpStaleVenues } from "@/components/perp-stale-venues";
import { PerpOiSkewTable } from "@/components/perp-oi-skew-table";
import { PerpOiSkewSymbols } from "@/components/perp-oi-skew-symbols";
import { PerpOiSkewMethodology } from "@/components/perp-oi-skew-methodology";

export const revalidate = 300;

const OI_SKEW_PATH = "/perps/oi-skew";
const OI_SKEW_URL = `${SITE.url}${OI_SKEW_PATH}`;
const OI_SKEW_TITLE = "Perp open interest skew on pool venues, live";
const LEDE = "mt-4 max-w-2xl text-base sm:text-lg text-ink-soft leading-snug";
const NOTICE = [
  "mb-4 rounded-lg border border-ink/15 bg-paper-soft/40 p-3",
  "text-sm text-ink-soft space-y-2",
].join(" ");
const FOOTER = [
  "mt-16 pt-6 border-t border-ink/10",
  "text-[12px] text-ink-soft leading-relaxed",
].join(" ");

function oiSkewDescription(screen: OiSkewScreen | null): string {
  const top = screen?.rows[0];
  if (!top) {
    return [
      "Where perp open interest is lopsided: long and short open interest",
      "on Gains, GMX, Ostium and Jupiter Perps, what each side pays or",
      "earns to hold, and order-book funding for the same symbols.",
    ].join(" ");
  }
  return oiSkewReading(top, perpVenueDisplayName(top.venue));
}

export async function generateMetadata(): Promise<Metadata> {
  const screen = screenOf(await fetchPerpOiSkew());
  return {
    ...pageMetadata({
      path: OI_SKEW_PATH,
      title: OI_SKEW_TITLE,
      description: oiSkewDescription(screen),
    }),
    other: buildCitationMeta({
      title: OI_SKEW_TITLE,
      url: OI_SKEW_URL,
      asOfIso: screen?.snapshotAt ?? null,
    }),
  };
}

function oiSkewJsonLd(screen: OiSkewScreen | null) {
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: "Home", item: SITE.url },
    { name: "Perp DEX leaderboard", item: `${SITE.url}/perps` },
    { name: "Open interest skew", item: OI_SKEW_URL },
  ]);
  if (!screen || screen.rows.length === 0) {
    return { "@context": "https://schema.org", "@graph": [breadcrumb] };
  }
  const dataset = {
    "@type": "Dataset",
    "@id": `${OI_SKEW_URL}#dataset`,
    name: "Perp open interest skew per pool market",
    description: [
      "Long and short open interest per market on perp venues that trade",
      "against a pool, the skew between them, and the annualised rate each",
      "side pays or earns to hold. Read from public venue APIs by",
      "OpenChainBench.",
    ].join(" "),
    url: OI_SKEW_URL,
    license: DATASET_LICENSE,
    creator: CREATOR_PUBLISHER,
    publisher: CREATOR_PUBLISHER,
    isAccessibleForFree: true,
    dateModified: screen.snapshotAt,
    variableMeasured: [
      "Long share of open interest",
      "Open interest skew",
      "Holding rate per side, annualised",
    ].map((name) => ({
      "@type": "PropertyValue",
      name,
      unitText: "percent",
    })),
  };
  return { "@context": "https://schema.org", "@graph": [breadcrumb, dataset] };
}

function OiSkewKpis({
  screen,
  delayed,
}: {
  screen: OiSkewScreen;
  delayed: boolean;
}) {
  const top = screen.rows[0];
  const fresh = screen.venues.filter((v) => !v.stale).length;
  const asOf = fmtAsOfUtc(screen.snapshotAt);
  const topLabel = top
    ? `Most lopsided, ${top.symbol} on ${perpVenueDisplayName(top.venue)}`
    : "Most lopsided";
  return (
    <section
      aria-label="Summary"
      className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6"
    >
      <PerpSummaryCard
        label="Pool markets"
        value={String(screen.rows.length)}
        tip="Pool markets with at least the floor open on each side."
      />
      <PerpSummaryCard
        label={topLabel}
        value={top ? `${fmtSideShare(top.longShare)} long` : "none"}
        tip="Long share of the market with the largest skew either way."
      />
      <PerpSummaryCard
        label="Venues covered"
        value={`${fresh} of ${screen.venues.length}`}
        tip="Venues read fresh. A stale venue is left out."
      />
      <PerpSummaryCard
        label={delayed ? "Delayed, data from" : "Snapshot"}
        value={asOf ? asOf.slice(11) : "unknown"}
        tip={asOf ? `Open interest read at ${asOf}.` : undefined}
      />
    </section>
  );
}

function ScreenNotices({
  screen,
  delayed,
}: {
  screen: OiSkewScreen;
  delayed: boolean;
}) {
  const stale = delayed ? [] : screen.venues.filter((v) => v.stale);
  if (!delayed && stale.length === 0) return null;
  return (
    <div className={NOTICE}>
      {delayed && (
        <p className="font-medium text-ink">
          Delayed: this is the last snapshot that could be read, more than 10
          minutes old. Open interest and rates may have moved since.
        </p>
      )}
      {stale.length > 0 && <PerpStaleVenues venues={stale} />}
    </div>
  );
}

function NoRows({ screen }: { screen: OiSkewScreen }) {
  if (screen.thinMarkets === 0) {
    return (
      <p className="text-sm text-ink-soft">
        No pool venue was read fresh in this snapshot, so there is no open
        interest split to show. The table fills again as soon as one is.
      </p>
    );
  }
  return (
    <p className="text-sm text-ink-soft">
      No fresh pool market has {fmtUnit(screen.minSideUsd, "usd")} open on both
      sides in this snapshot, so there is no split worth reading. The table
      fills again when one does.
    </p>
  );
}

function ScreenTable({
  screen,
  delayed,
}: {
  screen: OiSkewScreen;
  delayed: boolean;
}) {
  const venueNames = Object.fromEntries(
    screen.venues.map((v) => [v.venue, perpVenueDisplayName(v.venue)]),
  );
  return (
    <>
      <OiSkewKpis screen={screen} delayed={delayed} />
      <ScreenNotices screen={screen} delayed={delayed} />
      {screen.rows.length > 0 ? (
        <PerpOiSkewTable rows={screen.rows} venueNames={venueNames} />
      ) : (
        <NoRows screen={screen} />
      )}
      <PerpOiSkewSymbols
        fundingBySymbol={screen.fundingBySymbol}
        rows={screen.rows}
        name={perpVenueDisplayName}
      />
    </>
  );
}

function Unavailable({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-sm text-ink-faint italic">
      {children} Open interest per venue is on{" "}
      <Link href="/perps" className="underline">
        the perps hub
      </Link>
      .
    </p>
  );
}

function ScreenBody({ read }: { read: ScreenRead<OiSkewScreen> }) {
  switch (read.state) {
    case "missing":
      return (
        <Unavailable>
          No open interest skew snapshot could be read in the last 10 minutes.
        </Unavailable>
      );
    case "error":
      return (
        <Unavailable>
          The open interest skew snapshot could not be read.
        </Unavailable>
      );
    case "live":
    case "delayed":
      return (
        <ScreenTable screen={read.screen} delayed={read.state === "delayed"} />
      );
  }
}

export default async function PerpOiSkewPage() {
  const read = await fetchPerpOiSkew();
  const screen = screenOf(read);
  const asOf = screen ? fmtAsOfUtc(screen.snapshotAt) : null;

  return (
    <article className="mx-auto max-w-[1400px] px-4 sm:px-6 py-10 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(oiSkewJsonLd(screen)) }}
      />
      <nav aria-label="Breadcrumb" className="text-[12px] text-ink-faint mb-4">
        <Link href="/perps" className="hover:text-ink">
          Perp DEX leaderboard
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-ink-soft">Open interest skew</span>
      </nav>
      <header className="mb-8">
        <p className="label-mono text-teal-600 mb-2">Perpetuals screen</p>
        <h1 className="display text-4xl sm:text-5xl text-ink">
          Perp open interest skew
        </h1>
        <p className={LEDE}>
          Where open positions lean one way. On Gains, GMX, Ostium and Jupiter
          Perps, which publish long and short open interest separately: the
          share held by each side, and what each side pays or is paid a year to
          keep its position open. Order-book venues are shown by the sign of
          their funding.
        </p>
        {screen && asOf && (
          <p className="mt-2 text-xs text-ink-muted">
            {read.state === "delayed"
              ? "Delayed: data from"
              : "Open interest as of"}{" "}
            <time dateTime={screen.snapshotAt}>{asOf}</time>.
          </p>
        )}
      </header>

      <ScreenBody read={read} />

      <PerpOiSkewMethodology
        minSideUsd={screen?.minSideUsd ?? POOL_MIN_SIDE_OI_USD}
        thinMarkets={screen?.thinMarkets ?? null}
      />

      <footer className={FOOTER}>
        <h2 className="label-mono text-ink-faint mb-2">
          How OpenChainBench measures
        </h2>
        <p>
          Open interest, holding rates and funding come from each venue&apos;s
          public API through the perp-markets harness, one row per market. Data
          and methodology released under{" "}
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

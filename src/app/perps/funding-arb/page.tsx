import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import { buildCitationMeta, CREATOR_PUBLISHER, DATASET_LICENSE } from "@/lib/dataset-jsonld";
import { fmtAsOfUtc, fmtSignedPct } from "@/lib/format";
import { perpVenueDisplayName } from "@/lib/perp-venue-name";
import { fetchPerpFundingArb } from "@/lib/perp-funding-arb";
import type { ScreenRead } from "@/lib/perp-screen-read";
import { legsPublishOi } from "@/lib/perp-screens/funding-arb-legs";
import {
  COST_NOTIONAL_USD,
  NET_CARRY_HORIZON_DAYS,
  type FundingArbScreen,
  type VenueCoverage,
} from "@/lib/perp-screens/funding-arb";
import { PerpSummaryCard } from "@/components/perp-summary-card";
import { PerpFundingArbTable } from "@/components/perp-funding-arb-table";
import { PerpFundingArbMethodology } from "@/components/perp-funding-arb-methodology";

export const revalidate = 300;

const FUNDING_ARB_PATH = "/perps/funding-arb";
const FUNDING_ARB_URL = `${SITE.url}${FUNDING_ARB_PATH}`;
const FUNDING_ARB_TITLE = "Perp funding arbitrage across venues, live";
const BENCH_PILL = [
  "inline-flex items-center gap-1.5 rounded-full border",
  "border-teal-500/30 bg-teal-500/10 px-3 py-1 hover:bg-teal-500/15",
].join(" ");
const MONO = { fontFamily: "var(--font-mono, monospace)" };
const LEDE =
  "mt-4 max-w-2xl text-base sm:text-lg text-ink-soft leading-snug";
const NOTICE = [
  "mb-4 rounded-lg border border-ink/15 bg-paper-soft/40 p-3",
  "text-sm text-ink-soft space-y-2",
].join(" ");
const OPPORTUNITIES_TIP = [
  "Symbols quoted on two or more fresh venues",
  "with a gross APR above zero.",
].join(" ");
const TOP_APR_TIP = [
  "What the two legs collect together per year, before cost.",
  "A pair with a leg that publishes no open interest is not ranked here.",
].join(" ");
const FOOTER = [
  "mt-16 pt-6 border-t border-ink/10",
  "text-[12px] text-ink-soft leading-relaxed",
].join(" ");

function dollars(amount: number): string {
  return `$${amount.toLocaleString("en-US")}`;
}

function screenOf(read: ScreenRead<FundingArbScreen>) {
  return read.state === "live" || read.state === "delayed" ? read.screen : null;
}

function fundingArbDescription(screen: FundingArbScreen | null): string {
  const top = screen?.rows.find(legsPublishOi);
  if (!screen || !top) {
    return [
      "Cross-venue perp funding arbitrage: every symbol quoted on two or",
      "more venues, long where a long costs least, short where a short",
      "earns most, gross and net annualised carry.",
    ].join(" ");
  }
  return [
    `${screen.rows.length} perp symbols quoted on two or more`,
    `venues. Widest gross carry: ${top.symbol} at`,
    `${fmtSignedPct(top.grossAprPct)} a year. Funding normalised to 8h`,
    "and annualised.",
  ].join(" ");
}

export async function generateMetadata(): Promise<Metadata> {
  const screen = screenOf(await fetchPerpFundingArb());
  return {
    ...pageMetadata({
      path: FUNDING_ARB_PATH,
      title: FUNDING_ARB_TITLE,
      description: fundingArbDescription(screen),
    }),
    other: buildCitationMeta({
      title: FUNDING_ARB_TITLE,
      url: FUNDING_ARB_URL,
      asOfIso: screen?.snapshotAt ?? null,
    }),
  };
}

function fundingArbDatasetLd(screen: FundingArbScreen) {
  const net = `Net funding carry over ${screen.horizonDays} days, annualised`;
  return {
    "@type": "Dataset",
    "@id": `${FUNDING_ARB_URL}#dataset`,
    name: "Perp funding arbitrage: cross-venue funding carry per symbol",
    description: [
      "For each perp symbol quoted on two or more venues, the cheapest",
      "venue to hold a long and the cheapest to hold a short (funding, or",
      "a pool's holding rate), the gross carry between them, and the",
      "carry net of the measured round-trip",
      `trading cost at ${dollars(screen.notionalUsd)} amortised over`,
      `${screen.horizonDays} days. Read from public venue APIs by`,
      "OpenChainBench.",
    ].join(" "),
    url: FUNDING_ARB_URL,
    license: DATASET_LICENSE,
    creator: CREATOR_PUBLISHER,
    publisher: CREATOR_PUBLISHER,
    isAccessibleForFree: true,
    dateModified: screen.snapshotAt,
    variableMeasured: [
      "Funding rate, 8h equivalent",
      "Gross funding carry, annualised",
      net,
    ].map((name) => ({ "@type": "PropertyValue", name, unitText: "percent" })),
  };
}

function fundingArbJsonLd(screen: FundingArbScreen | null) {
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: "Home", item: SITE.url },
    { name: "Perp DEX leaderboard", item: `${SITE.url}/perps` },
    { name: "Funding arbitrage", item: FUNDING_ARB_URL },
  ]);
  const graph =
    screen && screen.rows.length > 0
      ? [breadcrumb, fundingArbDatasetLd(screen)]
      : [breadcrumb];
  return { "@context": "https://schema.org", "@graph": graph };
}

function KpiStrip({
  screen,
  delayed,
}: {
  screen: FundingArbScreen;
  delayed: boolean;
}) {
  const top = screen.rows.find(legsPublishOi);
  const positive = screen.rows.filter((r) => r.grossAprPct > 0).length;
  const fresh = screen.venues.filter((v) => !v.stale).length;
  const asOf = fmtAsOfUtc(screen.snapshotAt);
  return (
    <section
      aria-label="Summary"
      className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6"
    >
      <PerpSummaryCard
        label="Opportunities"
        value={String(positive)}
        tip={OPPORTUNITIES_TIP}
      />
      <PerpSummaryCard
        label={top ? `Top gross APR, ${top.symbol}` : "Top gross APR"}
        value={top ? fmtSignedPct(top.grossAprPct) : "none"}
        tip={TOP_APR_TIP}
      />
      <PerpSummaryCard
        label="Venues covered"
        value={`${fresh} of ${screen.venues.length}`}
        tip="Venues read fresh. A stale venue is left out of every pair."
      />
      <PerpSummaryCard
        label={delayed ? "Delayed, data from" : "Snapshot"}
        value={asOf ? asOf.slice(11) : "unknown"}
        tip={asOf ? `Venue funding read at ${asOf}.` : undefined}
      />
    </section>
  );
}

function staleLine(v: VenueCoverage): string {
  const lastRead = v.asOf ? fmtAsOfUtc(v.asOf) : null;
  const read = lastRead
    ? `last fresh read ${lastRead}`
    : "no successful read yet";
  const error = v.lastError
    ? `, last error ${v.lastError.replace("_", " ")}`
    : "";
  return `${perpVenueDisplayName(v.venue)}: ${read}${error}.`;
}

function ScreenNotices({
  screen,
  delayed,
}: {
  screen: FundingArbScreen;
  delayed: boolean;
}) {
  const stale = delayed ? [] : screen.venues.filter((v) => v.stale);
  if (!delayed && stale.length === 0 && screen.costTiers === "read") {
    return null;
  }
  return (
    <div className={NOTICE}>
      {delayed && (
        <p className="font-medium text-ink">
          Delayed: this is the last snapshot that could be read, more than
          10 minutes old. Rates and pairs may have moved since.
        </p>
      )}
      {stale.length > 0 && (
        <div>
          <p className="font-medium text-ink">Left out of this snapshot</p>
          <ul className="mt-1 space-y-0.5">
            {stale.map((v) => (
              <li key={v.venue}>{staleLine(v)}</li>
            ))}
          </ul>
        </div>
      )}
      {screen.costTiers === "unavailable" && (
        <p>
          Trading costs could not be read for this snapshot, so no pair shows
          a net APR. Gross APR is unaffected.
        </p>
      )}
    </div>
  );
}

function Unavailable({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-sm text-ink-faint italic">
      {children} Per-venue funding is live on{" "}
      <Link href="/benchmarks/perp-funding" className="underline">
        /benchmarks/perp-funding
      </Link>
      .
    </p>
  );
}

function ScreenBody({ read }: { read: ScreenRead<FundingArbScreen> }) {
  switch (read.state) {
    case "missing":
      return (
        <Unavailable>
          No funding arbitrage snapshot could be read in the last 10 minutes.
        </Unavailable>
      );
    case "error":
      return (
        <Unavailable>
          The funding arbitrage snapshot could not be read.
        </Unavailable>
      );
    case "live":
    case "delayed":
      return (
        <ScreenTable screen={read.screen} delayed={read.state === "delayed"} />
      );
  }
}

function ScreenTable({
  screen,
  delayed,
}: {
  screen: FundingArbScreen;
  delayed: boolean;
}) {
  const venueNames = Object.fromEntries(
    screen.venues.map((v) => [v.venue, perpVenueDisplayName(v.venue)]),
  );
  return (
    <>
      <KpiStrip screen={screen} delayed={delayed} />
      <ScreenNotices screen={screen} delayed={delayed} />
      {screen.rows.length > 0 ? (
        <PerpFundingArbTable
          rows={screen.rows}
          venueNames={venueNames}
          horizonDays={screen.horizonDays}
          notionalUsd={screen.notionalUsd}
        />
      ) : (
        <p className="text-sm text-ink-soft">
          No symbol is quoted on two fresh venues in this
          snapshot, so there is no pair to show. The screen fills again as
          soon as a second venue reads fresh.
        </p>
      )}
    </>
  );
}

export default async function PerpFundingArbPage() {
  const read = await fetchPerpFundingArb();
  const screen = screenOf(read);
  const asOf = screen ? fmtAsOfUtc(screen.snapshotAt) : null;

  return (
    <article className="mx-auto max-w-[1400px] px-4 sm:px-6 py-10 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: safeJsonLd(fundingArbJsonLd(screen)),
        }}
      />
      <nav aria-label="Breadcrumb" className="text-[12px] text-ink-faint mb-4">
        <Link href="/perps" className="hover:text-ink">
          Perp DEX leaderboard
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-ink-soft">Funding arbitrage</span>
      </nav>
      <header className="mb-8">
        <p className="label-mono text-teal-600 mb-2">Perpetuals screen</p>
        <h1 className="display text-4xl sm:text-5xl text-ink">
          Perp funding arbitrage across venues
        </h1>
        <p className={LEDE}>
          Every perp symbol quoted on two or more venues: go long where holding
          a long costs least, short where holding a short pays most, and
          collect the difference. Funding is normalised to 8 hours and every
          rate is annualised; the net column subtracts the measured cost of
          opening and closing both legs.
        </p>
        {screen && asOf && (
          <p className="mt-2 text-xs text-ink-muted">
            {read.state === "delayed" ? "Delayed: data from" : "Funding as of"}
            {" "}
            <time dateTime={screen.snapshotAt}>{asOf}</time>.
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
          {["perp-funding", "perp-funding-cost-30d", "perp-fees"].map((b) => (
            <Link key={b} href={`/benchmarks/${b}`} className={BENCH_PILL}>
              <span
                className="label-mono text-ink-faint text-[10px]"
                style={MONO}
              >
                Bench
              </span>
              <span className="text-ink">{b}</span>
            </Link>
          ))}
        </div>
      </header>

      <ScreenBody read={read} />

      <PerpFundingArbMethodology
        horizonDays={screen?.horizonDays ?? NET_CARRY_HORIZON_DAYS}
        notional={dollars(screen?.notionalUsd ?? COST_NOTIONAL_USD)}
      />

      <footer className={FOOTER}>
        <h2 className="label-mono text-ink-faint mb-2">
          How OpenChainBench measures
        </h2>
        <p>
          Funding, open interest and 24h volume come from each venue&apos;s
          public API through the perp-markets harness, one row per market,
          refreshed every minute. Trading cost comes from the perp-fees
          harness. Data and methodology released under{" "}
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

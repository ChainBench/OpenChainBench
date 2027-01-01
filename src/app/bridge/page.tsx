import Link from "next/link";
import { fetchBridgeHub, regionPhrase } from "@/lib/bridge-hub-stats";
import { BridgeHubTable, BridgeCorridorMatrix } from "@/components/bridge-hub-table";
import { AnswersForBench } from "@/components/answers-for-bench";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";
import { datedCollectionLd } from "@/lib/hub-dates";

const DESCRIPTION =
  "Cheapest all-in fee and fastest quote API for a $300 USDC bridge, eight bridges across four corridors, measured every five minutes from public endpoints.";

// The year follows the render clock: a typed year read as last year's page
// from 1 January on. generateMetadata runs per (re)render, a static
// `metadata` object would keep the build year until the next deploy.
export function generateMetadata(): import("next").Metadata {
  return pageMetadata({
    path: "/bridge",
    title: `Cheapest cross-chain bridge ${new Date().getUTCFullYear()}, live ranking`,
    description: DESCRIPTION,
  });
}

export const revalidate = 3600;

export default async function BridgeHubPage() {
  const hub = await fetchBridgeHub();

  const breadcrumbLd = {
    "@context": "https://schema.org",
    ...buildBreadcrumbJsonLd([
      { name: "Home", item: SITE.url },
      { name: "Bridge benchmarks", item: `${SITE.url}/bridge` },
    ]),
  };

  const itemListNode = hub
    ? {
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: "Cross-chain bridge benchmarks by OpenChainBench",
        description: DESCRIPTION,
        numberOfItems: hub.bridgeCount,
        itemListElement: hub.providers.map((p, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: p.name,
          url: `${SITE.url}/products/${p.slug}`,
        })),
      }
    : null;

  // The hub's dates live on the CollectionPage that carries the list,
  // because ItemList is not a CreativeWork and a date does not belong on
  // it. Before this the page served its numbers with no date at all.
  const itemListLd = itemListNode
    ? datedCollectionLd({
        path: "/bridge",
        url: `${SITE.url}/bridge`,
        name: "Cross-chain bridge benchmarks by OpenChainBench",
        itemList: itemListNode,
        dateModified: hub?.asOf ?? null,
      })
    : null;

  return (
    <article
      className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 sm:py-16"
      style={{
        background:
          "linear-gradient(180deg, rgba(99,102,241,0.05), rgba(99,102,241,0) 320px)",
      }}
    >
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
      />
      {itemListLd && (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(itemListLd) }}
        />
      )}

      <header className="mb-8">
        <p className="label-mono text-indigo-600 mb-2">Bridges</p>
        <h1 className="display text-4xl sm:text-5xl text-ink">
          Cross-chain bridge benchmarks, live.
        </h1>
        <p className="mt-4 max-w-2xl text-base sm:text-lg text-ink-soft leading-snug">
          Two live benches, sampled every five minutes from{" "}
          {hub ? regionPhrase(hub.liveRegions) : "three regions (EU-West, US-East, Singapore)"}. One measures the all-in cost of
          bridging $300 USDC across four Solana/Base/Arbitrum/HyperCore
          corridors. The other measures how fast each bridge returns a
          usable quote from each origin. Same corridors, same notional.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
          <Link
            href="/benchmarks/bridge-fee"
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 hover:bg-indigo-500/15"
          >
            <span
              className="label-mono text-ink-faint text-[10px]"
              style={{ fontFamily: "var(--font-mono, monospace)" }}
            >
              Bench 003
            </span>
            <span className="text-ink">bridge-fee</span>
          </Link>
          <Link
            href="/benchmarks/bridge-quote-latency"
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 hover:bg-indigo-500/15"
          >
            <span
              className="label-mono text-ink-faint text-[10px]"
              style={{ fontFamily: "var(--font-mono, monospace)" }}
            >
              Bench 002
            </span>
            <span className="text-ink">bridge-quote-latency</span>
          </Link>
          <span className="inline-flex items-center rounded-full border border-ink/10 px-3 py-1 text-ink-muted">
            {hub ? regionPhrase(hub.liveRegions) : "regions loading"}
          </span>
        </div>
        {hub?.asOf && (
          <p className="mt-3 label-mono text-ink-faint">
            As of{" "}
            <time dateTime={hub.asOf}>
              {hub.asOf.slice(0, 16).replace("T", " ")} UTC
            </time>
            , trailing 24h. Both benches were last read by then.
          </p>
        )}
      </header>

      {hub ? (
        <>
          <section className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-8">
            <SummaryCard
              label="Cheapest bridge"
              value={
                hub.cheapestName && hub.cheapestP50 != null
                  ? `${hub.cheapestName} · ${fmtPct(hub.cheapestP50)}`
                  : "..."
              }
              accent="#6366f1"
              tip="Lowest p50 all-in cost (fees + slippage + destination gas) for $300 USDC, trailing 24h, cross-corridor average."
            />
            <SummaryCard
              label="Fastest quote API"
              value={
                hub.fastestName && hub.fastestP50 != null
                  ? `${hub.fastestName} · ${fmtMs(hub.fastestP50)}`
                  : "..."
              }
              tip="Lowest p50 time-to-first-quote, trailing 24h, cross-corridor average."
            />
            <SummaryCard
              label="Bridges tracked"
              value={String(hub.bridgeCount)}
              tip="Across, deBridge, LI.FI, Mobula, Near Intents, Relay, Squid, Socket."
            />
          </section>

          <section className="mb-10">
            <div className="flex items-baseline justify-between gap-4 mb-1">
              <h2 className="display text-xl sm:text-2xl text-ink">
                Bridge leaderboard
              </h2>
              <div className="flex gap-3 text-[12px]">
                <Link
                  href="/benchmarks/bridge-fee"
                  className="text-ink-soft hover:text-ink underline"
                >
                  fee breakdown
                </Link>
                <Link
                  href="/benchmarks/bridge-quote-latency"
                  className="text-ink-soft hover:text-ink underline"
                >
                  quote speed breakdown
                </Link>
              </div>
            </div>
            <p className="text-sm text-ink-muted mb-4">
              Sorted by fee p50 (all-in cost at $300 USDC). Quote latency p50/p99 from bench 002. Success from fee bench. Trailing 24h.
            </p>
            <BridgeHubTable rows={hub.providers} />
          </section>

          <section className="mb-10">
            <div className="flex items-baseline justify-between gap-4 mb-1">
              <h2 className="display text-xl sm:text-2xl text-ink">
                Fee by corridor
              </h2>
              <Link
                href="/benchmarks/bridge-fee"
                className="text-[12px] text-ink-soft hover:text-ink underline"
              >
                full p50/p99 breakdown
              </Link>
            </div>
            <p className="text-sm text-ink-muted mb-4">
              All-in fee p50 per provider per route. Cross-corridor averages above can hide large per-route spreads: the cheapest bridge on Sol to Base is often not the cheapest on Arb to Sol.
            </p>
            <BridgeCorridorMatrix rows={hub.providers} />
          </section>

          <section className="mb-10">
            <h2 className="display text-xl sm:text-2xl text-ink mb-4">
              Three pricing architectures
            </h2>
            <div className="grid sm:grid-cols-3 gap-4">
              <ArchCard
                label="Intent layers"
                examples={["Mobula", "Relay", "Across", "Near Intents"]}
                body="Compress fees, slippage and destination gas into a single solver-quoted spread. Competitive on liquid corridors where multiple solvers compete on the same route."
              />
              <ArchCard
                label="Aggregators"
                examples={["LI.FI", "Squid", "Socket"]}
                body="Route through the cheapest available underlying bridge plus a thin markup. Benefit is route coverage: they surface paths that no single protocol quotes. Squid and Socket cover EVM corridors only."
              />
              <ArchCard
                label="Direct protocols"
                examples={["deBridge"]}
                body="Charge a native-token fee front-loaded into the quote. Fixed fee dominates at $300 notional; the leaderboard re-orders at $10k where that component dilutes."
              />
            </div>
          </section>

          <section className="mb-8">
            <h2 className="display text-xl sm:text-2xl text-ink mb-3">
              Corridors measured
            </h2>
            <div className="flex flex-wrap gap-2 mb-3">
              {hub.corridors.map((c) => (
                <span
                  key={c.value}
                  className="inline-flex items-center rounded-full border border-ink/10 px-3 py-1 text-[12px] text-ink-soft"
                >
                  {c.label}
                </span>
              ))}
            </div>
            <p className="text-sm text-ink-muted">
              Each provider may only quote a subset of corridors. The corridor matrix above shows which ones are supported and at what cost. Full p50/p90/p99 splits with regional breakdown are on the{" "}
              <Link
                href="/benchmarks/bridge-fee"
                className="underline hover:text-ink"
              >
                bridge-fee
              </Link>{" "}
              and{" "}
              <Link
                href="/benchmarks/bridge-quote-latency"
                className="underline hover:text-ink"
              >
                bridge-quote-latency
              </Link>{" "}
              bench pages.
            </p>
          </section>
        </>
      ) : (
        <section className="rounded-xl border border-ink/10 card-soft p-6 sm:p-8">
          <p className="label-mono text-[10px] text-ink-faint mb-2">
            Data warming up
          </p>
          <p className="text-sm text-ink-soft max-w-2xl leading-relaxed">
            The bridge snapshot has not been published yet. Individual bench
            pages are already live:
          </p>
          <ul className="mt-4 flex flex-wrap gap-2 text-[12.5px]">
            <li>
              <Link
                href="/benchmarks/bridge-fee"
                className="inline-flex rounded-full border border-ink/15 px-3 py-1 text-ink-soft hover:text-ink hover:border-ink/30"
              >
                bridge-fee
              </Link>
            </li>
            <li>
              <Link
                href="/benchmarks/bridge-quote-latency"
                className="inline-flex rounded-full border border-ink/15 px-3 py-1 text-ink-soft hover:text-ink hover:border-ink/30"
              >
                bridge-quote-latency
              </Link>
            </li>
          </ul>
        </section>
      )}

      {/* Four answer pages sit on these two benches and nothing outside /answers linked them
          from the bridge cluster. Same component the bench and perps pages use. */}
      <AnswersForBench
        benchSlugs={["bridge-fee", "bridge-quote-latency"]}
        heading="Questions these benchmarks answer"
      />

      <footer className="mt-16 pt-6 border-t border-ink/10 text-[12px] text-ink-soft leading-relaxed">
        <p className="label-mono text-ink-faint mb-2">Methodology</p>
        <p>
          Fee column: <code>bridge_cost_percent</code> (all-in: fees +
          slippage + destination gas) at $300 USDC, p50 over the trailing
          24h averaged across corridors each provider supports. Quote
          latency: wall-clock time from request send to last byte received,
          p50 via{" "}
          <code>
            histogram_quantile(0.50, sum by (le)
            (rate(bridge_quote_latency_ms_bucket[24h])))
          </code>
          . Benches run from{" "}
          {hub ? regionPhrase(hub.liveRegions) : "three regions (EU-West, US-East, Singapore)"}; regional breakdown on individual bench pages. Failures (quote_failed,
          unsupported route, timeout) excluded from aggregates, counted
          toward success rate.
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
    </article>
  );
}

function SummaryCard({
  label,
  value,
  accent,
  tip,
}: {
  label: string;
  value: string;
  accent?: string;
  tip?: string;
}) {
  return (
    <div
      className="card-soft rounded-lg p-3 sm:p-4 border border-ink/15"
      title={tip}
    >
      <p
        className="label-mono text-[10px] text-ink-faint mb-1 flex items-center gap-1.5"
        style={{ fontFamily: "var(--font-mono, monospace)" }}
      >
        {accent && (
          <span
            className="inline-block w-2 h-2 rounded-full"
            style={{ background: accent }}
          />
        )}
        {label}
      </p>
      <p className="text-lg sm:text-2xl font-semibold tabular-nums leading-tight">
        {value}
      </p>
    </div>
  );
}

function ArchCard({
  label,
  examples,
  body,
}: {
  label: string;
  examples: string[];
  body: string;
}) {
  return (
    <div className="card-soft rounded-xl border border-ink/10 p-4 sm:p-5">
      <p className="font-semibold text-ink mb-1">{label}</p>
      <p className="text-[11px] text-ink-faint mb-3">{examples.join(", ")}</p>
      <p className="text-sm text-ink-soft leading-relaxed">{body}</p>
    </div>
  );
}

function fmtPct(v: number): string {
  if (!Number.isFinite(v)) return "...";
  return `${v.toFixed(2)}%`;
}

function fmtMs(v: number): string {
  if (!Number.isFinite(v)) return "...";
  if (v < 1000) return `${Math.round(v)} ms`;
  return `${(v / 1000).toFixed(2)} s`;
}

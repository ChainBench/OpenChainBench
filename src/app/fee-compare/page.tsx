import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/page-metadata";
import { FeeCompareClient } from "@/components/fee-compare-client";
import { FeeCompareMethod } from "@/components/fee-compare-method";
import { DEFAULT_MARKET, parseMarket } from "@/lib/fee-compare/markets";
import { buildBreadcrumbJsonLd, safeJsonLd } from "@/lib/jsonld";
import { SITE } from "@/data/site";

export const metadata: Metadata = pageMetadata({
  path: "/fee-compare",
  title: "Perp DEX fee comparison: taker rates for any two venues",
  description:
    "Taker fee plus slippage between any two perp DEXs, for one asset and the trade size you pick.",
});

const VALID_VENUES = new Set(["hyperliquid", "gains", "dydx", "gmx-v2", "paradex", "edgex", "entropy"]);

export default async function FeeComparePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;

  const rawA = params.venueA ?? "hyperliquid";
  const rawB = params.venueB ?? "gains";
  const initialVenueA = VALID_VENUES.has(rawA) ? rawA : "hyperliquid";
  const initialVenueB = VALID_VENUES.has(rawB) && rawB !== initialVenueA ? rawB : "gains";
  const initialMarket = parseMarket(typeof params.market === "string" ? params.market : null) ?? DEFAULT_MARKET;

  // Only page on the site without JSON-LD until 2026-09: emit the same
  // BreadcrumbList shape every hub page ships, plus a WebApplication
  // node describing the comparison tool itself.
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbJsonLd([
        { name: "Home", item: SITE.url },
        { name: "Perp DEX leaderboard", item: `${SITE.url}/perps` },
        { name: "Perp DEX fee comparison", item: `${SITE.url}/fee-compare` },
      ]),
      {
        "@type": "WebApplication",
        "@id": `${SITE.url}/fee-compare#app`,
        name: "Perp DEX fee comparison",
        url: `${SITE.url}/fee-compare`,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        description:
          "Compare taker fees between any two perp DEXs on one asset, and what a trade of a given size costs on each.",
        publisher: { "@id": `${SITE.url}/#org` },
      },
    ],
  };

  return (
    <article className="mx-auto max-w-[720px] px-4 sm:px-6 py-10 sm:py-14">
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />
      <p className="font-sans text-[11px] uppercase tracking-[0.18em] text-ink-faint mb-3">
        Fee comparison
      </p>
      <h1 className="display text-3xl sm:text-4xl text-ink leading-[1.05]">
        Compare perp DEX fees
      </h1>
      <p className="mt-4 max-w-2xl text-base text-ink-soft leading-snug">
        Pick two venues, an asset, a trade size and a side to see what one
        market order costs on each: the taker fee plus the slippage, from the
        venue&apos;s live order book or, for Gains and GMX, from the price
        impact their contracts add to the oracle price.
      </p>
      <p className="mt-2 text-sm text-ink-faint">
        No API key required. Order books are read live on every comparison;
        fee rates come from each venue&apos;s public endpoints, refreshed
        every hour, except dYdX&apos;s published schedule. The
        cohort-wide ranking (taker fee plus spread plus impact, 24 h average)
        is on the{" "}
        <Link href="/perps" className="underline">
          perp DEX leaderboard
        </Link>
        .
      </p>

      <div className="mt-8">
        <FeeCompareClient
          initialVenueA={initialVenueA as "hyperliquid"}
          initialVenueB={initialVenueB as "gains"}
          initialMarket={initialMarket}
        />
      </div>

      <FeeCompareMethod />
    </article>
  );
}

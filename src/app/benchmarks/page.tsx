import type { Metadata } from "next";
import Link from "next/link";
import { getBenchmarksSafe, toBenchmarkCardData } from "@/data/benchmarks";
import { isThinRpcBench, isExpiredRpcPage } from "@/lib/provider-filters";
import { BenchmarkGrid } from "@/components/benchmark-grid";
import type { HubPageCardData } from "@/components/hub-page-card";
import { VenueSiteLink } from "@/components/venue-site-link";
import { safeJsonLd } from "@/lib/jsonld";
import { hubDateModified, datedCollectionLd } from "@/lib/hub-dates";
import {
  HIGH_LEVERAGE_DESCRIPTION,
  HIGH_LEVERAGE_PATH,
  HIGH_LEVERAGE_TITLE,
} from "@/lib/high-leverage-page";
import { pageMetadata } from "@/lib/page-metadata";

export const revalidate = 3600;

const DESCRIPTION =
  "Live benchmarks on RPC latency, perp DEX fees and volume, bridge cost, L1 finality and oracle deviation, measured continuously with an open methodology.";

// Through pageMetadata rather than a hand-written Metadata object. The helper
// ships a title absolute past 43 characters, because the layout template
// appends " · OpenChainBench" and the SERP cuts the tail. Writing the object
// by hand skipped that rule and rendered 75 characters, and set the social
// title to "All benchmarks", which says less than the page's own title.
export const metadata: Metadata = pageMetadata({
  path: "/benchmarks",
  title: "Crypto infrastructure benchmarks 2026: RPC, perps, bridges",
  description: DESCRIPTION,
});

const HUB_PAGES: HubPageCardData[] = [
  {
    href: HIGH_LEVERAGE_PATH,
    title: HIGH_LEVERAGE_TITLE,
    summary: HIGH_LEVERAGE_DESCRIPTION,
    category: "Trading",
    venues: ["Gains", "Nova", "Papertrade", "Aster Shield", "moon.com"],
    kind: "High-leverage calculator",
  },
];

export default async function BenchmarksPage() {
  // Thin chain RPC benches (< 3 providers) are noindex on their own page;
  // the index does not link them (see isThinRpcBench).
  const benchmarks = (await getBenchmarksSafe()).filter((b) => !isThinRpcBench(b) && !isExpiredRpcPage(b));

  // ItemList + BreadcrumbList JSON-LD so search engines and LLMs see the
  // page as a structured registry (the data is already in the DOM but
  // schema.org markup unlocks Dataset-listing rich results + grounded
  // citation by the LLM tier the rest of the site already optimises for).
  const itemListNode = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "OpenChainBench benchmarks",
    description: DESCRIPTION,
    numberOfItems: benchmarks.length,
    itemListOrder: "https://schema.org/ItemListOrderAscending",
    itemListElement: benchmarks.map((b, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `https://openchainbench.com/benchmarks/${b.slug}`,
      name: b.title,
    })),
  };

  // The hub's dates live on the CollectionPage that carries the list,
  // because ItemList is not a CreativeWork and a date does not belong on
  // it. Before this the page served its numbers with no date at all.
  const itemListLd = itemListNode
    ? datedCollectionLd({
        path: "/benchmarks",
        url: "https://openchainbench.com/benchmarks",
        name: "OpenChainBench benchmarks",
        itemList: itemListNode,
        dateModified: hubDateModified(benchmarks.map((b) => b.lastRunAt)),
      })
    : null;

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Home",
        item: "https://openchainbench.com/",
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "All benchmarks",
        item: "https://openchainbench.com/benchmarks",
      },
    ],
  };

  return (
    <article className="mx-auto max-w-[1400px] px-4 sm:px-6 py-12 sm:py-16">
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        dangerouslySetInnerHTML={{ __html: safeJsonLd(itemListLd) }}
      />
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
      />
      <header className="mb-10">
        <h1 className="display text-4xl sm:text-5xl text-ink">All benchmarks</h1>
        <p className="mt-4 max-w-2xl text-base sm:text-lg text-ink-soft leading-snug">
          {DESCRIPTION}
        </p>
        <p className="mt-2 max-w-2xl text-sm text-ink-faint">
          Trading at 500x or 1000x? The{" "}
          <Link href="/benchmarks/high-leverage" className="underline">
            high-leverage perp benchmark
          </Link>{" "}
          compares Gains, Nova, Papertrade, Aster Shield and{" "}
          <VenueSiteLink slug="moon" className="underline">
            moon.com
          </VenueSiteLink>{" "}
          on the same trade.
        </p>
      </header>
      <BenchmarkGrid benchmarks={benchmarks.map(toBenchmarkCardData)} pages={HUB_PAGES} />
    </article>
  );
}

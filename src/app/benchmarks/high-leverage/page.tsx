import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumb } from "@/components/breadcrumb";
import { PerpCostClient } from "@/components/perp-cost-client";
import { VenueSiteLink } from "@/components/venue-site-link";
import { SITE } from "@/data/site";
import { buildBreadcrumbJsonLd, safeJsonLd } from "@/lib/jsonld";
import { pageMetadata } from "@/lib/page-metadata";
import { HIGH_LEVERAGE_FLOOR, NOT_SHOWN } from "@/lib/perp-cost-model";

const PATH = "/benchmarks/high-leverage";
const TITLE = "500x and 1000x perps: cost and expected value";
const DESCRIPTION =
  "Gains, Nova, Papertrade, Aster Shield and moon.com on the same 500x or 1000x BTC or ETH trade: what each takes from a win and what the trade is worth on average.";

const LEVERAGES = [HIGH_LEVERAGE_FLOOR, 1000] as const;

export const metadata: Metadata = pageMetadata({
  path: PATH,
  title: TITLE,
  description: DESCRIPTION,
});

export default function HighLeverageBenchPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbJsonLd([
        { name: "Home", item: SITE.url },
        { name: "Benchmarks", item: `${SITE.url}/benchmarks` },
        { name: "High-leverage perps", item: `${SITE.url}${PATH}` },
      ]),
      {
        "@type": "WebApplication",
        "@id": `${SITE.url}${PATH}#app`,
        name: "High-leverage perp cost and expected value",
        url: `${SITE.url}${PATH}`,
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        description: DESCRIPTION,
        publisher: { "@id": `${SITE.url}/#org` },
      },
    ],
  };

  return (
    <article className="mx-auto max-w-[920px] px-4 py-10 sm:px-6 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />

      <Breadcrumb
        items={[
          { label: "Home", href: "/" },
          { label: "Benchmarks", href: "/benchmarks" },
          { label: "High-leverage perps" },
        ]}
      />
      <h1 className="display text-3xl leading-[1.05] text-ink sm:text-4xl">
        500x and 1000x: who leaves you the most
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-snug text-ink-soft">
        Only the products that open a BTC or ETH position at {HIGH_LEVERAGE_FLOOR}x or more are
        here: Gains and Nova on their fixed x500 pairs, Nova&apos;s BTC x1000 pair, Papertrade,
        Aster Shield in both fee modes, and{" "}
        <VenueSiteLink slug="moon" className="underline">
          moon.com
        </VenueSiteLink>
        . At 1000x a 0.1% move against you is the whole
        margin, so how a venue charges matters more than the leverage it advertises. A fee on
        notional is paid on every trade, won or lost; a fee on the gain is paid only when you win.
        Pick 500x or 1000x and drag the price move: the first table ranks what each product leaves
        you on a win, the last one weighs the win against the liquidation and gives the expected
        result of the trade.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-ink-faint">
        The{" "}
        <Link href="/benchmarks/perp-max-leverage-terms" className="underline">
          leverage terms benchmark
        </Link>{" "}
        reads the liquidation distance of Gains, Nova and Papertrade live; the figures here are
        fixed on the date beside each row. The same calculator across every leverage and the order-book venues is the{" "}
        <Link href="/tools/perp-cost" className="underline">
          perp leverage cost tool
        </Link>
        .
      </p>

      <div className="mt-8">
        <PerpCostClient venueSet="highLeverage" leverages={LEVERAGES} />
      </div>

      <footer className="mt-10 border-t border-rule pt-6 text-[13px] leading-relaxed text-ink-faint">
        <h2 className="display mb-3 text-lg text-ink">How these numbers were read</h2>
        <p className="mb-3">
          Every fee, threshold and cap is the one the{" "}
          <Link href="/tools/perp-cost" className="underline">
            perp leverage cost tool
          </Link>{" "}
          uses, read on chain or from each venue&apos;s public API on the date shown beside each
          row. Its page gives the source of every figure.{" "}
          <VenueSiteLink slug="moon" className="underline">
            moon.com
          </VenueSiteLink>{" "}
          publishes only its fee floor,
          so its row is a lower bound and is not ranked.
        </p>
        <p className="mb-3">
          <strong className="font-semibold text-ink">Not shown.</strong>{" "}
          {NOT_SHOWN.map((v, i) => (
            <span key={v.name}>
              {i > 0 ? " " : ""}
              {v.name}: {v.reason}.
            </span>
          ))}
        </p>
      </footer>
    </article>
  );
}

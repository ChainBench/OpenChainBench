import type { Metadata } from "next";
import Link from "next/link";
import { PerpCostClient } from "@/components/perp-cost-client";
import { VenueSiteLink } from "@/components/venue-site-link";
import { buildBreadcrumbJsonLd, safeJsonLd } from "@/lib/jsonld";
import { pageMetadata } from "@/lib/page-metadata";
import { MEASURED_AT, NOT_SHOWN, SPREADS_MEASURED_AT, VENUES } from "@/lib/perp-cost-model";
import { SITE } from "@/data/site";

const TITLE = "Perp leverage cost: fees, spread and liquidation";
const DESCRIPTION =
  "What each perp venue takes from the same leveraged trade: taker fee, half the quoted spread, and the move where a fee on the gain beats one on notional.";

export const metadata: Metadata = pageMetadata({
  path: "/tools/perp-cost",
  title: TITLE,
  description: DESCRIPTION,
});

export default function PerpCostToolPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbJsonLd([
        { name: "Home", item: SITE.url },
        { name: "Tools", item: `${SITE.url}/tools` },
        { name: "Perp leverage cost", item: `${SITE.url}/tools/perp-cost` },
      ]),
      {
        "@type": "WebApplication",
        "@id": `${SITE.url}/tools/perp-cost#app`,
        name: "Perp leverage cost calculator",
        url: `${SITE.url}/tools/perp-cost`,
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
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
      />

      <p className="mb-3 font-sans text-[11px] uppercase tracking-[0.18em] text-ink-faint">
        Tools
      </p>
      <h1 className="display text-3xl leading-[1.05] text-ink sm:text-4xl">
        What a leveraged trade actually costs you
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-snug text-ink-soft">
        Most products below charge a share of your <em>notional</em>, twice, whether you win or
        lose. Papertrade charges a share of your <em>gain</em>, once, and nothing if there is no
        gain; Aster Shield&apos;s profit mode takes 10% of the gain after its slippage, which a
        flat trade still pays;{" "}
        <VenueSiteLink slug="moon" className="underline">
          moon.com
        </VenueSiteLink>{" "}
        charges 1% of your margin to open, then a share of the
        gain. No single fee rate can hold both, so this computes what each one takes from the same
        trade. Drag the price move: the order changes, and where it changes is the answer.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-ink-faint">
        Cohort-wide rankings of taker fee, spread and impact live on the{" "}
        <Link href="/perps" className="underline">
          perp DEX leaderboard
        </Link>
        , and the maximum-leverage terms behind the liquidation column are the{" "}
        <Link href="/benchmarks/perp-max-leverage-terms" className="underline">
          leverage terms benchmark
        </Link>
        .
      </p>

      <div className="mt-8">
        <PerpCostClient />
      </div>

      <footer className="mt-10 border-t border-rule pt-6 text-[13px] leading-relaxed text-ink-faint">
        <h2 className="display mb-3 text-lg text-ink">How these numbers were read</h2>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Fees and spreads</strong> come from our own
          perp-fees measurements. Fees were read on {MEASURED_AT}, except the few rows that carry
          a later date of their own beside their provenance tag. Each order-book spread is the{" "}
          <strong className="font-semibold text-ink">median of 10,080 readings</strong>, one a
          minute over the seven days to {SPREADS_MEASURED_AT}, of what a market order of $1,000,
          $10,000, $100,000 and $1,000,000 pays over the mid: half the quoted spread plus the
          impact of its size, charged on each leg. A trade between two of those sizes is priced on
          the straight line between them. A size the visible book could not fill in 95% of the
          minutes is not used, so a venue leaves the table above the largest size it filled:
          $100,000 for Paradex, and for Lighter on BTC. Readings at
          or below zero are dropped first: a crossed or empty book is the reader failing rather
          than a tighter market, and Paradex produced 195 of them in that window. Until 21
          October each spread was instead a single tick, which is a sample of size one from a
          quantity that moves several-fold inside a minute, and it decided the whole figure on
          the two rows whose taker fee is zero. It also went wrong quietly: dYdX carried 8.4248
          bps on BTC against a median of 0.8495 over the week to 21 October, a value that never
          occurred on the day the page said it was read.{" "}
          <strong className="font-semibold text-ink">Paradex</strong> also publishes two taker
          tiers on the same market: its <code className="font-mono text-xs">fee_config</code> reads
          zero for an interactive order and 0.0200% a leg for an API or RPI one. The interactive
          tier is shown, because this page prices one trade for a person rather than for a
          programme. Two rows carry no spread, for different reasons:{" "}
          <strong className="font-semibold text-ink">Papertrade</strong> quotes one price and
          charges nothing to cross it, and <strong className="font-semibold text-ink">GMX v2</strong>{" "}
          has no book at all, so what a taker pays there is price impact against the pool, which
          this page excludes. Its position fee, read on 10 December, is 0.0400% on a trade that
          rebalances the pool and 0.0600% on one that does not; an open and its close normally
          fall one on each side, so the row carries 0.0500% a leg. <strong className="font-semibold text-ink">Maintenance
          requirements</strong> are marked by provenance in the liquidation column:{" "}
          <ProvenanceTag>api</ProvenanceTag> read from the venue&apos;s own endpoint,{" "}
          <ProvenanceTag>chain</ProvenanceTag> read from its contracts,{" "}
          <ProvenanceTag>docs</ProvenanceTag> derived from a documented rule rather than a published
          field. The figures are fixed in the page at that date, not polled live.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">The closing leg</strong> on the order books
          and Aster Shield is a fill at the exit price, so its fee and spread are charged on the
          position&apos;s value at that price: a winning long closes a position grown by the move,
          a winning short one shrunk by it. Gains, Nova and GMX v2 record the position&apos;s size
          in dollars when it opens and charge the closing fee on that size, so the move leaves it
          unchanged.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Gains</strong>, Arbitrum diamond{" "}
          <code className="font-mono text-xs">0xFF162c69…F169</code>:{" "}
          <code className="font-mono text-xs">pairs()</code> word 9 gives the fee index and{" "}
          <code className="font-mono text-xs">fees()</code> word 0 the position-size fee at 1e10.
          Standard pairs read a 0.0350% taker a leg with a 0.0100% pair spread and run 1.1x to 200x;
          the degen pairs 300 and 313 read 0.0200% with no spread, and their{" "}
          <code className="font-mono text-xs">pairMinLeverage</code> and{" "}
          <code className="font-mono text-xs">pairMaxLeverage</code> read 200x and 700x on
          16 December. The x1000 pairs 496 and 497 read 0.0150% with no spread and run 700x to
          1000x, read the same day. Gains&apos; app shows the two as one degen range from 500x to
          1000x, on pair 300 or 313 up to 700x and on 496 or 497 above, and this page does the
          same. The liquidation threshold also comes off chain,
          from <code className="font-mono text-xs">getPairLiquidationParams()</code>: standard pairs
          give up 90% of collateral at or below 25x and 75% at or above 60x, interpolated linearly
          in between, while the degen pairs read 80% flat, and so do the x1000 pairs, read on 24 December. The fee
          sits inside that trigger, so the
          room shown subtracts both fee legs from it. On the degen pairs the 80% threshold models a
          room of 0.1200% at 500x, which is the figure the table renders; eleven real liquidations
          fired at a median 59.4% of collateral instead, which works out at 0.1189%.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Nova</strong>, Arbitrum diamond{" "}
          <code className="font-mono text-xs">0x1410FA3F…34f3</code>: the same five reads on a
          deployment of the same Gains contract, so the thresholds of its standard and x500 pairs
          and the leverage bounds of its standard pair are identical to Gains and only the pricing
          differs. Its x500 pair carries no leverage of its own and takes its group&apos;s 500x to
          500.001x, which this page rounds to 500x. Its standard pair reads
          a <strong className="font-semibold text-ink">0.0500% taker a leg and no spread at all</strong>,
          against Gains&apos; 0.0350% with a 0.0100% spread, which is 5.0 bps a leg against 4.0 once
          the half-spread is counted on both sides. Word 7 of{" "}
          <code className="font-mono text-xs">pairs()</code> is the pair spread at 1e10 and reads
          zero on Nova, so the row carries zero rather than Gains&apos; value: copying the
          neighbouring figure would have put Nova at 5.5 bps and looked right beside the identical
          thresholds. The degen pairs share a 0.0200% fee a leg and a flat 80% threshold, but not
          their leverage bounds, minimum fee, minimum margin or borrowing rate: Nova&apos;s is fixed at
          500x where Gains&apos; degen runs 500x to 1000x, and the two rows can differ on a
          small position or over a long hold. Nova&apos;s borrowing is a flat rate per second,
          whatever the size: 15% a year on its standard pairs, none on its x500 pairs. Nova
          also lists x1000 pairs, BTC at index 458 and ETH at 462 in its own registry, where Gains
          lists other markets at those indexes: their group bounds read 999.999x to
          1000x, their fee group 0.0100% a leg, no spread, the same flat 80% threshold and 60% a
          year of borrowing. The three Nova rows were read on 18 December and carry that date
          beside their provenance tag.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Aster Shield</strong>, from the keyless{" "}
          <code className="font-mono text-xs">/bapi/futures/v1/public/future/simple/symbols</code>{" "}
          endpoint read on 10 December. You pick one of two fee modes when you open: 10% of a
          winning trade&apos;s gain after the slippage on both legs, which is what <code className="font-mono text-xs">shareRate</code>{" "}
          reads on BTC and ETH although the docs still say 15%, or 0.03% of notional on each leg.
          Fills are at the mark price with a minimum slippage of 1 bp on BTC and 2.5 bps on ETH,
          counted here as the half-spread; the venue raises it with volatility, so that is a floor.
          Liquidation fires when the loss reaches{" "}
          <code className="font-mono text-xs">liqLostRate</code> of the margin: 80% up to 20x, then
          75%, 70% and 65% as leverage climbs, with the 75% band ending at 200x on BTC and 100x on
          ETH. Leverage runs 10x to 1001x; this page stops at 1000x. The docs do not say whether
          the margin left at that point comes back, so both rows treat it as lost. A position&apos;s
          profit is capped at <code className="font-mono text-xs">positionMaxProfitUsdt</code>,
          120,000 USDT up to 20x on BTC and down to 80,000 at high leverage, and the rows keep no
          more than that; a position above{" "}
          <code className="font-mono text-xs">maxNetNotionalUsdt</code>, 8M USDT on BTC and 5M on
          ETH, is listed as too large to open.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">
            <VenueSiteLink slug="moon" className="underline">
              moon.com
            </VenueSiteLink>
          </strong>
          , from the trading settings
          and the per-market risk settings its app reads, read once by hand on 10 December. A bet
          pays 1% of the wager to open, not of the position. A winning close pays the gain times{" "}
          <code className="font-mono text-xs [overflow-wrap:anywhere]">
            max(25%, (1 - 15%) / (1 + 0.0789% / max(move, 0.01%)))
          </code>
          , the formula its own app uses to show a bet&apos;s profit, on BTC and ETH alike: you keep
          about 48% of the gain on a 0.1% move, 61% on 0.2% and 73% on 0.5%. Profit is capped at $500,000 a
          bet. Leverage runs 1x to 1000x, and a bet closes the moment it has lost the whole wager,
          so the room is one over the leverage; this row takes the opening fee as paid on top of the
          wager, which leaves that room at its widest. The holding fee after eight hours is not
          read, and its row leaves it out.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Papertrade&apos;s</strong> haircut is its own
          published formula,{" "}
          <code className="font-mono text-xs [overflow-wrap:anywhere]">
            scale = (1 - baseRate) / (1 + 1/(move x rateMultiplier) + referenceNotional/(10^6 x move
            x positionMultiplier))
          </code>
          , with baseRate 10%, rateMultiplier 15,000, referenceNotional $100,000 and
          positionMultiplier 814.598 on BTC and 483.979 on ETH, read again on 10 December. Before the
          scale, the move is cut by a 0.2 bps deadband and, between 0.75 and 6 bps, by a holdback of{" "}
          <code className="font-mono text-xs [overflow-wrap:anywhere]">
            3.597 x width x u^2 x (1 - u)^2
          </code>{" "}
          that peaks at about 1.2 bps, and the gain itself is measured at that smaller move. A 2%
          win fee comes off last. This is the standard curve; on weekends and other quiet hours the
          venue switches to an off-hours curve that holds back up to about 2 bps between 0.3 and 10
          bps, so a small win there pays less than shown. Its bust buffer comes from <code className="font-mono text-xs">/state/trading</code>{" "}
          and is an offset before the zero-equity price, so the room is one over the leverage minus
          the buffer, not the buffer itself. The haircut uses a constant reference notional rather
          than your position size, by design, so it does not vary with how much you trade. The
          same endpoint caps an account&apos;s open positions at $10,000,000 in{" "}
          <code className="font-mono text-xs">accountOiCapRaw</code>; this page applies the cap to
          the one trade it prices, so a larger position is listed as too large to open.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Not shown.</strong>{" "}
          {NOT_SHOWN.map((v, i) => (
            <span key={v.name}>
              {i > 0 ? " " : ""}
              {v.name}: {v.reason}.
            </span>
          ))}{" "}
          A missing row beats a wrong one on a page of money figures.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Small positions.</strong> Gains and Nova
          charge their fee on the larger of the position and the fee group&apos;s{" "}
          <code className="font-mono text-xs">minPositionSizeUsd</code>, read from each one&apos;s{" "}
          <code className="font-mono text-xs">trading-variables</code> on 10 December, so a leg
          costs at least $0.10 on Gains, $0.63 on Nova&apos;s standard pair, $1.00 on its x500 pair
          and $0.05 on its x1000 pair. Aster Shield needs 5 USDT of margin, Papertrade $10 of
          margin and a position of $500, and Hyperliquid a
          position of $10 to open, and the contract behind Gains and Nova refuses a margin
          under five times the pair&apos;s{" "}
          <code className="font-mono text-xs">pairMinFeeUsd</code>: $3.125 on Nova&apos;s standard
          pair and $5 on its x500 pair. Below that the row is listed as too small. The order books
          other than Hyperliquid publish no minimum this page could read, and{" "}
          <VenueSiteLink slug="moon" className="underline">
            moon.com
          </VenueSiteLink>
          &apos;s $1
          minimum bet is the smallest margin this page takes.
        </p>

        <p className="mb-3">
          <strong className="font-semibold text-ink">Excluded from every figure:</strong> funding
          and GMX&apos;s price impact. The closing fee and spread charged at liquidation, and
          borrowing, are excluded too, except in the expected result, which charges the round trip
          at liquidation where the venue returns equity, and Gains&apos; and Nova&apos;s hourly
          rates over the expected hold. All of them move the real trigger closer than shown,
          and the longer a position is held the more they matter. Gains charges its degen rate per
          Arbitrum block, counted here at 12,652 blocks an hour, the mean of the 30 days to 18
          December. Gains&apos; degen rate is the
          pair&apos;s floor until the position alone passes 17.1% of the pair&apos;s $3M
          open-interest cap on BTC ($513,000) or 18.5% on ETH ($555,000); above that the trade is
          the heavier side and its rate grows with its size, up to 70% of the cap ($2.1M). Above
          700x the degen row trades on the x1000 pairs, which charge the same rate against a $250,000 cap, so it grows past $42,750 on BTC and
          $46,250 on ETH and stops at $175,000. The table does not check that cap, nor the
          $100,000 one on each of Nova&apos;s x1000 pairs: a row above it is a position the venue would
          refuse. Each pair also belongs to a group with its own rate, and
          Gains charges the larger of the two; the group&apos;s is the lower at every size. edgeX
          and GMX also tier their maintenance requirement by position size and open interest; the
          base tier is used here. The model covers{" "}
          {VENUES.length} products across {new Set(VENUES.map((v) => v.name)).size} venues, on BTC
          and ETH only.
        </p>
      </footer>
    </article>
  );
}

function ProvenanceTag({ children }: { children: React.ReactNode }) {
  return (
    <span className="font-sans text-[10px] uppercase tracking-[0.1em] text-ink-muted">
      {children}
    </span>
  );
}

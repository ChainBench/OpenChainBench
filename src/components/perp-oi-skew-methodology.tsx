import { VENUE_STALE_AFTER_MS } from "@/lib/perp-screens/funding-arb";
import { fmtUnit } from "@/lib/format";
import { PerpMethodItem } from "@/components/perp-method-item";

const MINUTE_MS = 60_000;

export function PerpOiSkewMethodology({
  minSideUsd,
  thinMarkets,
}: {
  minSideUsd: number;
  thinMarkets: number | null;
}) {
  const floor = fmtUnit(minSideUsd, "usd");
  return (
    <section className="mt-12 max-w-3xl" aria-labelledby="method">
      <h2 id="method" className="display text-xl sm:text-2xl text-ink mb-4">
        How the screen is computed
      </h2>
      <dl className="space-y-4 text-sm text-ink-soft leading-relaxed">
        <PerpMethodItem term="Skew and long share">
          Long share is long open interest ÷ (long + short). Skew is (long −
          short) ÷ (long + short): +100% means every open position is long,
          −100% every one is short, 0 an even split. The table is sorted by the
          size of the skew, either direction.
        </PerpMethodItem>
        <PerpMethodItem term="Where the split comes from">
          Gains, GMX, Ostium and Jupiter Perps trade against a pool, which takes
          the other side of the net, so their longs and shorts differ and each
          venue publishes both in dollars. GMX and Ostium value each side at
          the mark price. Jupiter Perps values longs at the mark price and
          shorts at their size when opened; Gains values both sides at their
          size when opened.
          Each GMX pool and each Gains degen pair is its own market, so one
          symbol can have several rows on one venue.
        </PerpMethodItem>
        <PerpMethodItem term="Why order books show funding only">
          On an order book every contract has one long and one short holder, so
          long and short open interest are always equal and no venue publishes a
          split. Funding is the signal instead: positive funding means longs pay
          shorts, which happens when more traders want to be long than short at
          the price. Each symbol in the table is listed below it with the order
          books where longs pay and where shorts pay.
        </PerpMethodItem>
        <PerpMethodItem term="What each side pays">
          Pool venues charge each side its own holding rate, funding and borrow
          together. The rate is annualised as rate × 8,760 ÷ interval hours ×
          100, assuming today&apos;s rate holds for a year. Positive means the
          holder pays; negative means the holder is paid. On Jupiter Perps both
          sides pay a borrow fee, so nobody is paid to hold. A market whose
          venue gives no rate, such as a Gains pair on its older borrowing
          model, reads &quot;not available&quot;, never zero.
        </PerpMethodItem>
        <PerpMethodItem term="Thin markets left out">
          A market with less than {floor} open on either side is left out: a
          side holding a few dollars gives a skew near 100% and a rate of
          thousands of percent a year that nobody could earn.
          {thinMarkets !== null &&
            ` ${thinMarkets} pool markets are under it in this snapshot.`}
        </PerpMethodItem>
        <PerpMethodItem term="Freshness">
          The perp-markets harness reads every venue each minute, and the screen
          is recomputed each minute from that snapshot. A venue whose last
          successful read is older than {VENUE_STALE_AFTER_MS / MINUTE_MS}{" "}
          minutes is left out and listed above the table. This page is rebuilt
          at most every 5 minutes; the time under the title is the snapshot
          it shows.
        </PerpMethodItem>
      </dl>
    </section>
  );
}

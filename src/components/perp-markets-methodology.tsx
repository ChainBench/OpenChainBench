import { VENUE_STALE_AFTER_MS } from "@/lib/perp-screens/funding-arb";
import { PerpMethodItem } from "@/components/perp-method-item";

const MINUTE_MS = 60_000;

export function PerpMarketsMethodology() {
  return (
    <section className="mt-12 max-w-3xl" aria-labelledby="method">
      <h2 id="method" className="display text-xl sm:text-2xl text-ink mb-4">
        What is counted
      </h2>
      <dl className="space-y-4 text-sm text-ink-soft leading-relaxed">
        <PerpMethodItem term="One row per symbol">
          Venues name the same coin differently. 1000PEPE, kPEPE and PEPE are
          one symbol here, and every price is for one token. Only crypto
          perpetuals are listed: no spot, options, dated futures, stocks or
          currencies.
        </PerpMethodItem>
        <PerpMethodItem term="Venues">
          A venue counts once per symbol, even when it lists several markets
          for it, such as GMX pools or a Gains degen pair.
        </PerpMethodItem>
        <PerpMethodItem term="Open interest">
          One side of all open positions, in USD. On an order book every long
          has a short, so one side is what the venue publishes. On a pool
          venue (Gains, GMX, Ostium, Jupiter) the pool takes the other side,
          so longs and shorts differ; the explorer counts half of longs plus
          shorts, the same one-sided measure. A venue that publishes no open
          interest, such as Binance, is counted as missing, never as zero:
          the total covers the venues that publish it, and the cell says how
          many of the listing venues that is.
        </PerpMethodItem>
        <PerpMethodItem term="Volume 24h">
          Each trade counted once, in USD, summed over the venues that
          publish it. A venue without a figure is missing, not zero.
        </PerpMethodItem>
        <PerpMethodItem term="Mark, median">
          The median of the venues&apos; mark prices, so one venue&apos;s
          outlier does not move it.
        </PerpMethodItem>
        <PerpMethodItem term="Funding 8h, low to high">
          Positive funding means longs pay shorts. Venues settle every 1, 2,
          4 or 8 hours; each rate is scaled to 8 hours (rate × 8 ÷ interval
          hours) and annualised (rate × 8,760 ÷ interval hours). The range
          runs from the lowest to the highest venue. Pool venues charge each
          side its own holding rate instead of funding; those rates are on
          the symbol page and are not in the range.
        </PerpMethodItem>
        <PerpMethodItem term="Tightest spread">
          Best ask minus best bid, divided by their midpoint, in basis points:
          the lowest across the venues that publish their top of book.
        </PerpMethodItem>
        <PerpMethodItem term="Fresh venues only">
          The perp-markets harness reads every venue each minute, and the
          explorer is rebuilt from it every minute. A venue whose last
          successful read was older than {VENUE_STALE_AFTER_MS / MINUTE_MS}{" "}
          minutes when the explorer was built is left out of every total and
          listed above the table. The symbol page still shows its last rows,
          marked stale. An explorer snapshot more than 10 minutes old is
          shown as delayed.
        </PerpMethodItem>
      </dl>
    </section>
  );
}

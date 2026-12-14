import {
  POOL_MIN_SIDE_OI_USD,
  VENUE_STALE_AFTER_MS,
} from "@/lib/perp-screens/funding-arb";
import { fmtUnit } from "@/lib/format";

const MINUTE_MS = 60_000;

function MethodItem({
  term,
  children,
}: {
  term: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="font-medium text-ink">{term}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

export function PerpFundingArbMethodology({
  horizonDays,
  notional,
}: {
  horizonDays: number;
  notional: string;
}) {
  return (
    <section className="mt-12 max-w-3xl" aria-labelledby="method">
      <h2 id="method" className="display text-xl sm:text-2xl text-ink mb-4">
        How the screen is computed
      </h2>
      <dl className="space-y-4 text-sm text-ink-soft leading-relaxed">
        <MethodItem term="Sign convention">
          Positive funding means longs pay shorts. Negative funding means
          shorts pay longs.
        </MethodItem>
        <MethodItem term="8h rate and APR">
          Venues settle funding every 1, 2, 4 or 8 hours. Each rate is scaled to
          an 8-hour period (rate × 8 ÷ interval hours) and annualised as rate
          × 8,760 ÷ interval hours × 100. The current rate is assumed to hold
          for the year; nothing is averaged.
        </MethodItem>
        <MethodItem term="Pool venues">
          A venue where a pool takes the other side of every trade publishes
          no funding. It charges each side its own holding rate, funding and
          borrow together, so a long and a short can both pay. The screen uses
          the rate of the side held. A pool market with neither funding nor a
          holding rate is left out, and so is one with less than{" "}
          {fmtUnit(POOL_MIN_SIDE_OI_USD, "usd")} open on either side: there
          the rate one side receives is the other side&apos;s payment spread
          over a few dollars, and reads as thousands of percent a year. A pool
          venue can list several markets for one symbol; each is quoted, and
          a pair never uses two markets of the same venue.
        </MethodItem>
        <MethodItem term="Order-book depth">
          An order-book market with less than{" "}
          {fmtUnit(POOL_MIN_SIDE_OI_USD, "usd")} open interest is left out
          for the same reason. A venue that publishes no open interest is
          kept and its leg reads &quot;OI not published&quot;; a pair with
          such a leg is never the top gross APR in the summary.
        </MethodItem>
        <MethodItem term="Long leg, short leg, gross APR">
          Each leg shows the annualised rate that side pays; a negative rate
          means it is paid. For every symbol quoted on two or more venues, the
          screen takes the long and the short on different venues that pay
          the least together. Gross APR is what the two legs collect together
          at today&apos;s rates: minus the sum of the two rates. On funding
          venues alone this is the highest funding minus the lowest. Ties go
          to the venue whose identifier sorts first.
        </MethodItem>
        <MethodItem term="Net APR">
          Shown only when both legs have a measured all-in cost for a{" "}
          {notional} market order on that asset (taker fee plus half spread
          plus impact, 24h average, perp-fees benchmark). The round trip is
          opening and closing both legs, 2 × (long cost + short cost) in basis
          points, spread over a {horizonDays}-day hold and annualised, then
          subtracted from the gross APR. The benchmark walks the ask side, so
          the short leg uses the same figure as a long. A pair without a
          measured cost on either leg reads &quot;not measured&quot;; it is
          never treated as free.
        </MethodItem>
        <MethodItem term="Fresh venues only">
          The perp-markets harness reads every venue each minute. A venue
          whose last successful read is older than{" "}
          {VENUE_STALE_AFTER_MS / MINUTE_MS} minutes is left out of every pair
          and listed above the table.
        </MethodItem>
        <MethodItem term="Not modeled">
          Slippage beyond the {notional} tier, borrow fees outside pool
          venues, margin and collateral cost, transfer cost between venues,
          funding rate changes during the hold, and the price gap between the
          two contracts.
        </MethodItem>
      </dl>
    </section>
  );
}

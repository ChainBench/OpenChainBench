import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { CollapsibleCard } from "@/components/collapsible-card";
import { MethodologyBullets } from "@/components/methodology-bullets";
import { OutboundLink } from "@/components/outbound-link";
import { SITE } from "@/data/site";

const LOCAL_SOURCE_REF = "dev";

type VenueMethod = {
  name: string;
  fee: string;
  slippage: string;
  endpoints: ReadonlyArray<string>;
  code: ReadonlyArray<string>;
};

const VENUE_METHODS: ReadonlyArray<VenueMethod> = [
  {
    name: "Hyperliquid",
    fee: "The taker rate Hyperliquid returns for an account with no trading volume, read from its userFees endpoint, times the market's fee multiplier when the asset trades on a HIP-3 dex.",
    slippage: "Walks the live l2Book order book. When its 20 levels per side cannot fill the size, walks the book grouped to 4 significant figures, still priced from the full book's mid.",
    endpoints: ["api.hyperliquid.xyz/info"],
    code: ["src/lib/fee-compare/hyperliquid.ts"],
  },
  {
    name: "EntropyIO",
    fee: "Hyperliquid's rate for the same market, on EntropyIO's io dex when it lists the asset and on Hyperliquid's native market otherwise, plus EntropyIO's builder fee: the builder fees EntropyIO collected divided by the notional it routed on the last complete UTC day, from Hyperliquid's per-builder fill export. Without that day's figure EntropyIO shows as unavailable instead of an estimate.",
    slippage: "The same Hyperliquid order book walk: EntropyIO orders fill on Hyperliquid's book.",
    endpoints: ["api.hyperliquid.xyz/info", "stats-data.hyperliquid.xyz (builder fills)"],
    code: [
      "src/lib/fee-compare/entropy.ts",
      "harnesses/hyperliquid-frontends/cmd/script/metrics.go",
    ],
  },
  {
    name: "Gains",
    fee: "The position size fee of the pair's fee group, from Gains' trading variables.",
    slippage: "Gains has no order book. Half the pair's spread, plus the volume impact from its depth bands and recent open interest, plus the skew impact from the long and short open interest on USDC collateral. A trade that reduces the skew gets a better price, so this can be negative.",
    endpoints: ["backend-arbitrum.gains.trade/trading-variables", "backend-pricing.eu.gains.trade/charts"],
    code: ["src/lib/fee-compare/venues.ts", "src/lib/fee-compare/gains-execution.ts"],
  },
  {
    name: "dYdX v4",
    fee: "dYdX's published tier-0 schedule, 5 bps taker and 1 bps maker. It is the only rate not read live; the market must be ACTIVE on the indexer.",
    slippage: "Walks the indexer's live order book.",
    endpoints: ["indexer.dydx.trade/v4"],
    code: ["src/lib/fee-compare/venues.ts"],
  },
  {
    name: "GMX",
    fee: "The average position fee paid on the last 50 GMX trades in that market with USDC collateral, from the GMX Subsquid indexer. A trade charged more than 1% is left out of the average.",
    slippage: "GMX has no order book. Half the gap between GMX's oracle min and max price, plus the price impact computed from the market's long and short open interest and its impact factors, read from the GMX DataStore contract on Arbitrum and capped as the contract caps it. GMX charges that impact when the position closes.",
    endpoints: ["gmx.squids.live", "arbitrum-api.gmxinfra.io", "arb1.arbitrum.io/rpc (DataStore 0xFD70…992d8)"],
    code: [
      "src/lib/fee-compare/gmx.ts",
      "src/lib/fee-compare/gmx-execution.ts",
      "src/lib/fee-compare/gmx-datastore.ts",
    ],
  },
  {
    name: "Paradex",
    fee: "The taker fee Paradex charges in its web app (the interactive fee), from its markets endpoint.",
    slippage: "Walks the interactive order book, 100 levels per side.",
    endpoints: ["api.prod.paradex.trade/v1"],
    code: ["src/lib/fee-compare/venues.ts"],
  },
  {
    name: "EdgeX",
    fee: "The contract's default taker fee rate, from EdgeX's contract list.",
    slippage: "Walks the live depth, 200 levels per side.",
    endpoints: ["edgex-prod-v2.edgex.exchange/api/v2/public"],
    code: ["src/lib/fee-compare/venues.ts"],
  },
];

const COST_DEFINITION: ReadonlyArray<string> = [
  "Cost is the taker fee plus the slippage of one market order that opens a position, in bps of the trade size and in dollars.",
  "The fee is the base rate a new account pays: volume tiers, staking and referral discounts are not applied. Two parts are averages of what traders recently paid instead: GMX's position fee and EntropyIO's builder fee.",
  "Slippage is measured from the mid price at the moment you compare.",
  "Not counted: closing the position, except GMX's price impact which GMX charges at close, and funding or borrowing.",
];

const BOOK_WALK_STEPS: ReadonlyArray<string> = [
  "Levels with a price or size that is zero, negative or not a number are dropped.",
  "The mid price is the average of the best bid and the best ask. An empty book, or a crossed one where the best bid is above the best ask, is not priced.",
  "The order fills level by level from the best ask for a long, from the best bid for a short, until the trade size is reached.",
  "Slippage is the amount paid minus the filled quantity valued at the mid price (the reverse for a short), shown in bps of that value.",
  "When the book cannot fill the whole size, the page says the book is too thin and how much it could fill. It never extrapolates past the last level.",
];

const RUNTIME_RULES: ReadonlyArray<string> = [
  "Order books are read again on every comparison. Fee rates are kept for one hour per venue and market; a failed read is retried after one minute. Gains and GMX contract state is kept for 30 seconds.",
  "Each request to a venue times out after 8 seconds. A failed order book or price impact read, or an empty or crossed book, is retried once.",
  "Every response is checked against a schema before use. A venue that cannot be read shows as unavailable, never as a guessed number.",
];

function sourceUrl(path: string, view: "blob" | "tree" = "blob"): string {
  const ref = process.env.VERCEL_GIT_COMMIT_SHA || LOCAL_SOURCE_REF;
  return `${SITE.github}/${view}/${ref}/${path}`;
}

function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <OutboundLink className="lnk inline break-all" href={href}>
      {children}
      <span className="sr-only"> on GitHub</span>
      <ArrowUpRight size={12} strokeWidth={2} className="inline ml-0.5" />
    </OutboundLink>
  );
}

function CardText({ children }: { children: ReactNode }) {
  return (
    <div className="text-sm leading-relaxed text-ink-soft">{children}</div>
  );
}

function VenueSources({ venue }: { venue: VenueMethod }) {
  return (
    <div className="border-t border-ink/10 pt-3">
      <h3 className="font-semibold text-ink">{venue.name}</h3>
      <dl className="mt-1.5 space-y-1.5">
        <div>
          <dt className="inline font-semibold text-ink">Fee. </dt>
          <dd className="inline">{venue.fee}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Slippage. </dt>
          <dd className="inline">{venue.slippage}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Read from </dt>
          <dd className="inline font-mono text-xs break-all">
            {venue.endpoints.join(", ")}
          </dd>
        </div>
        <div>
          <dt className="inline font-semibold text-ink">Code </dt>
          <dd className="inline font-mono text-xs">
            {venue.code.map((path, i) => (
              <span key={path}>
                {i > 0 && ", "}
                <SourceLink href={sourceUrl(path)}>
                  {path.slice(path.lastIndexOf("/") + 1)}
                </SourceLink>
              </span>
            ))}
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function FeeCompareMethod() {
  return (
    <section aria-label="How the comparison is computed" className="mt-10 space-y-3">
      <CollapsibleCard id="methodology" title="Methodology" open>
        <CardText>
          <p>
            Every rate and cost the comparator shows comes from the venue
            itself: its public API, its indexer or its contracts on chain,
            read by the comparator code linked below. The only rate written
            into that code is dYdX&apos;s published fee schedule.
          </p>
          <MethodologyBullets bullets={COST_DEFINITION} />
          <p className="mt-4">
            Under each result, a link opens the API response it was computed
            from. The page reads <code>venueA.market</code>,{" "}
            <code>venueB.market</code> and <code>simulated</code>;{" "}
            <code>rateBps</code> and <code>rateNote</code> belong to the
            API&apos;s wallet history comparison and are not shown here.
          </p>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs">
            <SourceLink href={sourceUrl("src/lib/fee-compare", "tree")}>
              Comparator source code
            </SourceLink>
            <SourceLink href={sourceUrl("src/app/api/fee-compare/route.ts")}>
              API route
            </SourceLink>
          </p>
        </CardText>
      </CollapsibleCard>

      <CollapsibleCard
        id="venue-sources"
        title={`Where each venue's numbers come from (${VENUE_METHODS.length} venues)`}
      >
        <CardText>
          <div className="space-y-3">
            {VENUE_METHODS.map((venue) => (
              <VenueSources key={venue.name} venue={venue} />
            ))}
          </div>
        </CardText>
      </CollapsibleCard>

      <CollapsibleCard id="book-walk" title="How order book slippage is computed">
        <CardText>
          <ol className="list-decimal space-y-2 pl-5">
            {BOOK_WALK_STEPS.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          <p className="mt-3 font-mono text-xs">
            <SourceLink href={sourceUrl("src/lib/fee-compare/orderbook.ts")}>
              orderbook.ts
            </SourceLink>
          </p>
        </CardText>
      </CollapsibleCard>

      <CollapsibleCard id="freshness" title="Freshness, retries and failures">
        <MethodologyBullets bullets={RUNTIME_RULES} />
        <p className="mt-3 font-mono text-xs">
          <SourceLink href={sourceUrl("src/lib/fee-compare/index.ts")}>
            index.ts
          </SourceLink>
          {", "}
          <SourceLink href={sourceUrl("src/lib/fee-compare/http.ts")}>
            http.ts
          </SourceLink>
        </p>
      </CollapsibleCard>
    </section>
  );
}

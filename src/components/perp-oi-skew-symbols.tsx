import { fmtSignedPct } from "@/lib/format";
import { fmtSideShare } from "@/lib/perp-screens/oi-skew-reading";
import type {
  OiSkewRow,
  SymbolFunding,
  VenueFunding,
} from "@/lib/perp-screens/oi-skew";

const LIST = "mt-0.5 text-[12px] text-ink-soft leading-relaxed";

function venueCount(n: number): string {
  return n === 1 ? "1 order book" : `${n} order books`;
}

function FundingGroup({
  label,
  quotes,
  name,
}: {
  label: string;
  quotes: VenueFunding[];
  name: (venue: string) => string;
}) {
  if (quotes.length === 0) return null;
  const venues = quotes
    .map((q) => `${name(q.venue)} ${fmtSignedPct(q.aprPct)}`)
    .join(", ");
  return (
    <div className="mt-2">
      <p className="text-[12.5px] text-ink">
        {label} on {venueCount(quotes.length)}
      </p>
      <p className={LIST}>{venues}</p>
    </div>
  );
}

function SymbolCard({
  funding,
  pools,
  name,
}: {
  funding: SymbolFunding;
  pools: OiSkewRow[];
  name: (venue: string) => string;
}) {
  const quoted =
    funding.longsPay.length +
    funding.shortsPay.length +
    funding.nobodyPays.length;
  return (
    <li className="card-soft rounded-lg border border-ink/10 p-3 sm:p-4">
      <h3 className="font-semibold text-ink">{funding.symbol}</h3>
      <p className="mt-2 label-mono text-[10px] text-ink-faint">
        Pool venues, long share
      </p>
      <ul className="mt-1 text-[12.5px] text-ink space-y-0.5">
        {pools.map((r) => (
          <li key={`${r.venue}:${r.venueSymbol}`}>
            {name(r.venue)}{" "}
            <span className="text-ink-faint">{r.venueSymbol}</span>{" "}
            <span className="mono tabular-nums">
              {fmtSideShare(r.longShare)} long
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 label-mono text-[10px] text-ink-faint">
        Order books, funding, APR
      </p>
      {quoted === 0 ? (
        <p className={LIST}>No order book quotes funding on this symbol.</p>
      ) : (
        <>
          <FundingGroup
            label="Longs pay shorts"
            quotes={funding.longsPay}
            name={name}
          />
          <FundingGroup
            label="Shorts pay longs"
            quotes={funding.shortsPay}
            name={name}
          />
          <FundingGroup
            label="Zero funding"
            quotes={funding.nobodyPays}
            name={name}
          />
        </>
      )}
    </li>
  );
}

export function PerpOiSkewSymbols({
  fundingBySymbol,
  rows,
  name,
}: {
  fundingBySymbol: SymbolFunding[];
  rows: OiSkewRow[];
  name: (venue: string) => string;
}) {
  if (fundingBySymbol.length === 0) return null;
  return (
    <section className="mt-12" aria-labelledby="by-symbol">
      <h2 id="by-symbol" className="display text-xl sm:text-2xl text-ink">
        The same symbol on order books
      </h2>
      <p className="mt-2 max-w-3xl text-sm text-ink-soft leading-relaxed">
        Order books publish no long/short split: every contract has one long and
        one short holder. Their funding sign shows which side pays to stay open,
        so it is set here next to the pool split for each symbol in the table.
      </p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fundingBySymbol.map((f) => (
          <SymbolCard
            key={f.symbol}
            funding={f}
            pools={rows.filter((r) => r.symbol === f.symbol)}
            name={name}
          />
        ))}
      </ul>
    </section>
  );
}

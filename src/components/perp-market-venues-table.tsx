import { fmtAsOfUtc, fmtPriceUsd, fmtSignedPct, fmtUnit } from "@/lib/format";
import type { VenueCoverage } from "@/lib/perp-screens/funding-arb";
import type { MarketDetail, VenueMarket } from "@/lib/perp-screens/markets";

const HEAD = [
  "px-3 py-2 text-[10.5px] font-medium uppercase tracking-wide",
  "text-ink-faint whitespace-nowrap",
].join(" ");
const NUM_HEAD = `${HEAD} text-right`;
const CELL = "px-3 py-2 text-right mono tabular-nums whitespace-nowrap";
const SUB = "block text-[11px] text-ink-faint";
const FAINT = "text-ink-faint text-[11px]";
const MONO = { fontFamily: "var(--font-mono, monospace)" };

function openInterestCell(m: VenueMarket) {
  if (m.openInterestUsd !== undefined) {
    return <td className={CELL}>{fmtUnit(m.openInterestUsd, "usd")}</td>;
  }
  if (!m.openInterestSplit) {
    return <td className={`${CELL} ${FAINT}`}>not published</td>;
  }
  const { longUsd, shortUsd } = m.openInterestSplit;
  return (
    <td className={CELL}>
      L {fmtUnit(longUsd, "usd")} · S {fmtUnit(shortUsd, "usd")}
      <span className={SUB}>pool, long and short</span>
    </td>
  );
}

function bookCell(m: VenueMarket) {
  if (!m.book) return <td className={`${CELL} ${FAINT}`}>not published</td>;
  return (
    <td className={CELL}>
      {fmtPriceUsd(m.book.bidUsd)} / {fmtPriceUsd(m.book.askUsd)}
      {m.spreadBps !== undefined && (
        <span className={SUB}>spread {fmtUnit(m.spreadBps, "bp")}</span>
      )}
    </td>
  );
}

function holdingCell(m: VenueMarket) {
  if (m.funding) {
    return (
      <td className={CELL}>
        {fmtSignedPct(m.funding.rate8hPct)}
        <span className={SUB}>
          {fmtSignedPct(m.funding.aprPct)} APR, paid every{" "}
          {m.funding.intervalHours}h
        </span>
      </td>
    );
  }
  if (m.carry) {
    return (
      <td className={CELL}>
        long {fmtSignedPct(m.carry.longAprPct)} · short{" "}
        {fmtSignedPct(m.carry.shortAprPct)}
        <span className={SUB}>pool rate per side, APR, positive pays</span>
      </td>
    );
  }
  return <td className={`${CELL} ${FAINT}`}>not published</td>;
}

function readCell(m: VenueMarket, venue: VenueCoverage | undefined) {
  const asOf = venue?.asOf ? fmtAsOfUtc(venue.asOf) : null;
  const time = asOf ? asOf.slice(11) : "no successful read";
  if (!m.stale) return <td className={`${CELL} text-ink-soft`}>{time}</td>;
  return (
    <td className={CELL}>
      <span className="font-medium text-ink">stale</span>
      <span className={SUB}>last read {time}, left out of totals</span>
    </td>
  );
}

function VenueRow({
  market: m,
  venue,
  name,
}: {
  market: VenueMarket;
  venue: VenueCoverage | undefined;
  name: string;
}) {
  return (
    <tr className={`border-t border-ink/5 ${m.stale ? "opacity-70" : ""}`}>
      <th scope="row" className="px-3 py-2 text-left font-normal">
        <span className="font-medium text-ink">{name}</span>
        <span className="ml-1.5 text-[10.5px] uppercase text-ink-faint">
          {m.kind}
        </span>
        <span className={SUB}>{m.venueSymbol}</span>
      </th>
      <td className={CELL}>{fmtPriceUsd(m.markUsd)}</td>
      {bookCell(m)}
      {openInterestCell(m)}
      {m.volume24hUsd === undefined ? (
        <td className={`${CELL} ${FAINT}`}>not published</td>
      ) : (
        <td className={CELL}>{fmtUnit(m.volume24hUsd, "usd")}</td>
      )}
      {holdingCell(m)}
      {readCell(m, venue)}
    </tr>
  );
}

export function PerpMarketVenuesTable({
  detail,
  venueNames,
}: {
  detail: MarketDetail;
  venueNames: Record<string, string>;
}) {
  const coverage = new Map(detail.venues.map((v) => [v.venue, v]));
  return (
    <section
      className="card-soft rounded-xl border border-ink/10 overflow-x-auto"
      aria-labelledby="venues-caption"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scroll
      tabIndex={0}
    >
      <table className="w-full min-w-[960px] text-[12.5px]">
        <caption id="venues-caption" className="sr-only">
          Every venue market for {detail.summary.symbol}: mark, top of book,
          open interest, 24h volume, funding or pool holding rate, last read
        </caption>
        <thead style={MONO}>
          <tr className="bg-paper-soft/60">
            <th scope="col" className={`${HEAD} text-left`}>Venue</th>
            <th scope="col" className={NUM_HEAD}>Mark</th>
            <th scope="col" className={NUM_HEAD}>Bid / ask</th>
            <th scope="col" className={NUM_HEAD}>Open interest</th>
            <th scope="col" className={NUM_HEAD}>Volume 24h</th>
            <th scope="col" className={NUM_HEAD}>Funding 8h or pool rate</th>
            <th scope="col" className={NUM_HEAD}>Last read, UTC</th>
          </tr>
        </thead>
        <tbody>
          {detail.markets.map((m) => (
            <VenueRow
              key={`${m.venue}:${m.venueSymbol}`}
              market={m}
              venue={coverage.get(m.venue)}
              name={venueNames[m.venue] ?? m.venue}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}

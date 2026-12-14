import { fmtSignedPct, fmtUnit } from "@/lib/format";
import type {
  FundingArbRow,
  FundingQuote,
} from "@/lib/perp-screens/funding-arb";

const CELL = "px-2 py-1.5 text-right mono tabular-nums whitespace-nowrap";
const HEAD = "px-2 py-1.5 font-medium text-right";
const VENUE_HEAD = "px-2 py-1.5 font-normal whitespace-nowrap text-left";
const KIND = "ml-1.5 text-[10.5px] uppercase text-ink-faint";

function openInterest(q: FundingQuote): string {
  if (q.openInterestUsd !== undefined) {
    return fmtUnit(q.openInterestUsd, "usd");
  }
  if (q.openInterestSplit === undefined) return "not published";
  const { longUsd, shortUsd } = q.openInterestSplit;
  return `L ${fmtUnit(longUsd, "usd")} · S ${fmtUnit(shortUsd, "usd")}`;
}

function volumeLabel(q: FundingQuote): string {
  return q.volume24hUsd === undefined
    ? "not published"
    : fmtUnit(q.volume24hUsd, "usd");
}

function costLabel(q: FundingQuote): string {
  return q.costBps === undefined
    ? "not measured"
    : `${q.costBps.toFixed(1)} bps`;
}

function rate8h(q: FundingQuote): string {
  return q.funding8hPct === undefined
    ? "no funding"
    : fmtSignedPct(q.funding8hPct);
}

export function PerpFundingArbQuotes({
  row,
  name,
  notionalUsd,
}: {
  row: FundingArbRow;
  name: (venue: string) => string;
  notionalUsd: number;
}) {
  return (
    <table className="w-full text-[12px]">
      <caption className="sr-only">
        Holding cost on every market quoting {row.symbol}
      </caption>
      <thead>
        <tr className="text-[10.5px] uppercase tracking-wide text-ink-faint">
          <th scope="col" className={`${HEAD} text-left`}>
            Venue
          </th>
          <th scope="col" className={HEAD}>Market</th>
          <th scope="col" className={HEAD}>Basis</th>
          <th scope="col" className={HEAD}>Interval</th>
          <th scope="col" className={HEAD}>Funding 8h</th>
          <th scope="col" className={HEAD}>Long pays, APR</th>
          <th scope="col" className={HEAD}>Short pays, APR</th>
          <th scope="col" className={HEAD}>Open interest</th>
          <th scope="col" className={HEAD}>Volume 24h</th>
          <th scope="col" className={HEAD}>
            Cost ${notionalUsd.toLocaleString("en-US")}
          </th>
        </tr>
      </thead>
      <tbody>
        {row.quotes.map((q) => (
          <tr
            key={`${q.venue}:${q.venueSymbol}`}
            className="border-t border-ink/5"
          >
            <th scope="row" className={`${VENUE_HEAD} text-ink`}>
              {name(q.venue)}
              <span className={KIND}>{q.kind}</span>
            </th>
            <td className={`${CELL} text-ink-soft`}>{q.venueSymbol}</td>
            <td className={`${CELL} text-ink-soft`}>
              {q.basis === "funding" ? "funding" : "pool carry"}
            </td>
            <td className={CELL}>{q.intervalHours}h</td>
            <td className={CELL}>{rate8h(q)}</td>
            <td className={CELL}>{fmtSignedPct(q.longAprPct)}</td>
            <td className={CELL}>{fmtSignedPct(q.shortAprPct)}</td>
            <td className={CELL}>{openInterest(q)}</td>
            <td className={CELL}>{volumeLabel(q)}</td>
            <td className={CELL}>{costLabel(q)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

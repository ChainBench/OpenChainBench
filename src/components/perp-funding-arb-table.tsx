"use client";

import { useId, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { fmtSignedPct } from "@/lib/format";
import type {
  FundingArbRow,
  FundingQuote,
} from "@/lib/perp-screens/funding-arb";
import {
  legQuote,
  publishesOi,
} from "@/lib/perp-screens/funding-arb-legs";
import {
  ArbFilters,
  matchesArbFilters,
  PAIR_LABEL,
  type ArbFilterState,
} from "@/components/perp-funding-arb-filters";
import { PerpFundingArbQuotes } from "@/components/perp-funding-arb-quotes";

type SortKey = "symbol" | "grossAprPct" | "netAprPct" | "venues";
type SortDir = "ascending" | "descending";

const NOT_MEASURED = "not measured";
const MONO = { fontFamily: "var(--font-mono, monospace)" };
const HEADER_CLASS =
  "px-3 py-2 text-[10.5px] font-medium uppercase tracking-wide text-ink-faint";
const NUM_CELL = "px-3 py-2 text-right mono tabular-nums whitespace-nowrap";
const FOCUS = "focus-visible:outline-2 focus-visible:outline-teal-500";
const STATUS_CLASS =
  "px-3 sm:px-4 py-2 text-[11px] text-ink-faint border-b border-ink/8";
const ROW_BUTTON = [
  FOCUS,
  "w-full min-h-9 px-3 py-2 inline-flex items-center gap-1.5",
  "font-medium text-ink",
].join(" ");

const SORT_LABEL: Record<SortKey, string> = {
  symbol: "Symbol",
  grossAprPct: "Gross APR",
  netAprPct: "Net APR",
  venues: "Venues",
};

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

function measuredPct(v: number | undefined): string {
  return v === undefined ? NOT_MEASURED : fmtSignedPct(v);
}

function arbSortValue(row: FundingArbRow, key: SortKey): number | undefined {
  if (key === "venues") return row.venueCount;
  if (key === "symbol") return undefined;
  return row[key];
}

function compareArbRows(key: SortKey, dir: SortDir) {
  const factor = dir === "ascending" ? 1 : -1;
  return (a: FundingArbRow, b: FundingArbRow): number => {
    if (key === "symbol") {
      return factor * collator.compare(a.symbol, b.symbol);
    }
    const av = arbSortValue(a, key);
    const bv = arbSortValue(b, key);
    if (av === undefined && bv === undefined) return 0;
    if (av === undefined) return 1;
    if (bv === undefined) return -1;
    return factor * (av - bv);
  };
}

export function PerpFundingArbTable({
  rows,
  venueNames,
  horizonDays,
  notionalUsd,
}: {
  rows: FundingArbRow[];
  venueNames: Record<string, string>;
  horizonDays: number;
  notionalUsd: number;
}) {
  const [filters, setFilters] = useState<ArbFilterState>({
    query: "",
    pair: "all",
    minVenues: 2,
    minApr: "",
  });
  const [sortKey, setSortKey] = useState<SortKey>("grossAprPct");
  const [sortDir, setSortDir] = useState<SortDir>("descending");
  const captionId = useId();

  const shown = useMemo(
    () =>
      rows
        .filter((r) => matchesArbFilters(r, filters))
        .sort(compareArbRows(sortKey, sortDir)),
    [rows, filters, sortKey, sortDir],
  );

  const handleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "descending" ? "ascending" : "descending"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "symbol" ? "ascending" : "descending");
  };

  function name(venue: string): string {
    return venueNames[venue] ?? venue;
  }
  const sorting = { sortKey, sortDir, onSort: handleSort };

  return (
    <div className="card-soft rounded-xl border border-ink/10">
      <ArbFilters
        rows={rows}
        filters={filters}
        onChange={(next) => setFilters((f) => ({ ...f, ...next }))}
      />
      <p role="status" className={STATUS_CLASS} style={MONO}>
        {shown.length} of {rows.length} pairs, sorted by{" "}
        {SORT_LABEL[sortKey]}, {sortDir}.
      </p>
      <section
        className="overflow-x-auto"
        aria-labelledby={captionId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scroll
        tabIndex={0}
      >
        <table className="w-full min-w-[760px] text-[12.5px]">
          <caption id={captionId} className="sr-only">
            Funding arbitrage pairs per symbol: gross and net annualised
            carry, long leg and short leg
          </caption>
          <thead>
            <tr className="bg-paper-soft/60 text-left">
              <SortHeader column="symbol" align="left" {...sorting} />
              <SortHeader column="grossAprPct" align="right" {...sorting} />
              <SortHeader column="netAprPct" align="right" {...sorting} />
              <PlainHeader>Long leg, pays</PlainHeader>
              <PlainHeader>Short leg, pays</PlainHeader>
              <SortHeader column="venues" align="right" {...sorting} />
              <PlainHeader>Pair</PlainHeader>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <ArbRow
                key={row.symbol}
                row={row}
                name={name}
                horizonDays={horizonDays}
                notionalUsd={notionalUsd}
              />
            ))}
          </tbody>
        </table>
      </section>
      {shown.length === 0 && (
        <p className="p-4 text-sm text-ink-soft">
          No pair matches these filters. Clear the symbol search or lower the
          minimum APR.
        </p>
      )}
    </div>
  );
}

function PlainHeader({ children }: { children: React.ReactNode }) {
  return (
    <th scope="col" className={HEADER_CLASS} style={MONO}>
      {children}
    </th>
  );
}

function SortHeader({
  column,
  align,
  sortKey,
  sortDir,
  onSort,
}: {
  column: SortKey;
  align: "left" | "right";
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
}) {
  const sort = sortKey === column ? sortDir : undefined;
  const button = [
    HEADER_CLASS,
    FOCUS,
    "w-full min-h-6 whitespace-nowrap inline-flex items-center gap-1",
    align === "right" ? "justify-end" : "",
    sort ? "text-ink" : "hover:text-ink",
  ].join(" ");
  const arrow =
    sort === "descending" ? "▼" : sort === "ascending" ? "▲" : "↕";
  return (
    <th
      scope="col"
      aria-sort={sort}
      className={`p-0 ${align === "right" ? "text-right" : "text-left"}`}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={button}
        style={MONO}
      >
        {SORT_LABEL[column]}
        <span aria-hidden="true" className="text-[9px]">
          {arrow}
        </span>
      </button>
    </th>
  );
}

function LegCell({
  quote,
  side,
  name,
}: {
  quote: FundingQuote | undefined;
  side: "long" | "short";
  name: string;
}) {
  const apr = side === "long" ? quote?.longAprPct : quote?.shortAprPct;
  return (
    <td className="px-3 py-2 whitespace-nowrap">
      <span className="text-ink">{name}</span>
      <span className="ml-1.5 mono tabular-nums text-ink-soft">
        {measuredPct(apr)}
      </span>
      {quote?.basis === "carry" && (
        <span className="block text-[11px] text-ink-faint">
          {quote.venueSymbol}
        </span>
      )}
      {quote && !publishesOi(quote) && (
        <span className="block text-[11px] text-ink-faint">
          OI not published
        </span>
      )}
    </td>
  );
}

function netTitle(row: FundingArbRow, horizonDays: number): string {
  if (row.roundTripBps === undefined) {
    return "A leg has no measured trading cost for this asset";
  }
  const bps = row.roundTripBps.toFixed(1);
  return `Round trip ${bps} bps, spread over ${horizonDays} days`;
}

function ArbRow({
  row,
  name,
  horizonDays,
  notionalUsd,
}: {
  row: FundingArbRow;
  name: (venue: string) => string;
  horizonDays: number;
  notionalUsd: number;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const netTone =
    row.netAprPct === undefined ? "text-ink-faint text-[11px]" : "text-ink";
  const chevron = [
    "h-3.5 w-3.5 text-ink-faint transition-transform",
    "motion-reduce:transition-none",
    open ? "rotate-90" : "",
  ].join(" ");

  return (
    <>
      <tr className="border-t border-ink/5 hover:bg-paper-soft/40">
        <th scope="row" className="p-0 text-left font-normal">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={() => setOpen((o) => !o)}
            className={ROW_BUTTON}
          >
            <ChevronRight aria-hidden="true" className={chevron} />
            {row.symbol}
          </button>
        </th>
        <td className={`${NUM_CELL} text-ink font-semibold`}>
          {fmtSignedPct(row.grossAprPct)}
        </td>
        <td
          className={`${NUM_CELL} ${netTone}`}
          title={netTitle(row, horizonDays)}
        >
          {measuredPct(row.netAprPct)}
        </td>
        <LegCell
          quote={legQuote(row, row.long)}
          side="long"
          name={name(row.long.venue)}
        />
        <LegCell
          quote={legQuote(row, row.short)}
          side="short"
          name={name(row.short.venue)}
        />
        <td className={`${NUM_CELL} text-ink-soft`}>{row.venueCount}</td>
        <td className="px-3 py-2 whitespace-nowrap text-ink-soft">
          {PAIR_LABEL[row.pairType]}
        </td>
      </tr>
      {open && (
        <tr id={detailId} className="bg-paper-soft/40">
          <td colSpan={7} className="px-3 py-3">
            <PerpFundingArbQuotes
              row={row}
              name={name}
              notionalUsd={notionalUsd}
            />
          </td>
        </tr>
      )}
    </>
  );
}

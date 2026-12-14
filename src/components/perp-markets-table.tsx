"use client";

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import { fmtPriceUsd, fmtSignedPct, fmtUnit } from "@/lib/format";
import type { MarketSummary } from "@/lib/perp-screens/markets";
import { perpMarketHref } from "@/lib/perp-screens/market-href";
import {
  MarketFilters,
  matchesMarketFilters,
  type MarketFilterState,
} from "@/components/perp-markets-filters";
import {
  PlainHeader,
  SortHeader,
  type SortDir,
} from "@/components/perp-sort-header";

type SortKey = "symbol" | "venues" | "openInterest" | "volume24h" | "spread";

const SORT_LABEL: Record<SortKey, string> = {
  symbol: "Symbol",
  venues: "Venues",
  openInterest: "Open interest",
  volume24h: "Volume 24h",
  spread: "Tightest spread",
};

const MONO = { fontFamily: "var(--font-mono, monospace)" };
const NUM_CELL = "px-3 py-2 text-right mono tabular-nums whitespace-nowrap";
const SUB = "block text-[11px] text-ink-faint";
const FAINT = "text-ink-faint text-[11px]";
const STATUS_CLASS =
  "px-3 sm:px-4 py-2 text-[11px] text-ink-faint border-b border-ink/8";
const SYMBOL_LINK = [
  "inline-flex min-h-9 items-center px-3 py-2 font-medium text-ink",
  "hover:underline underline-offset-2",
  "focus-visible:outline-2 focus-visible:outline-teal-500",
].join(" ");

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

function sortValue(m: MarketSummary, key: SortKey): number | undefined {
  if (key === "venues") return m.venues.length;
  if (key === "openInterest") return m.openInterest?.usd;
  if (key === "volume24h") return m.volume24h?.usd;
  if (key === "spread") return m.tightestSpread?.bps;
  return undefined;
}

function compareMarkets(key: SortKey, dir: SortDir) {
  const factor = dir === "ascending" ? 1 : -1;
  return (a: MarketSummary, b: MarketSummary): number => {
    if (key === "symbol") return factor * collator.compare(a.symbol, b.symbol);
    const av = sortValue(a, key);
    const bv = sortValue(b, key);
    if (av === undefined && bv === undefined) return 0;
    if (av === undefined) return 1;
    if (bv === undefined) return -1;
    return factor * (av - bv) || collator.compare(a.symbol, b.symbol);
  };
}

export function PerpMarketsTable({
  markets,
  venueNames,
}: {
  markets: MarketSummary[];
  venueNames: Record<string, string>;
}) {
  const [filters, setFilters] = useState<MarketFilterState>({
    query: "",
    venue: "all",
    mix: "all",
  });
  const [sortKey, setSortKey] = useState<SortKey>("volume24h");
  const [sortDir, setSortDir] = useState<SortDir>("descending");
  const captionId = useId();

  const shown = useMemo(
    () =>
      markets
        .filter((m) => matchesMarketFilters(m, filters))
        .sort(compareMarkets(sortKey, sortDir)),
    [markets, filters, sortKey, sortDir],
  );

  const handleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDir((d) => (d === "descending" ? "ascending" : "descending"));
      return;
    }
    setSortKey(key);
    const ascending = key === "symbol" || key === "spread";
    setSortDir(ascending ? "ascending" : "descending");
  };
  const name = (venue: string) => venueNames[venue] ?? venue;
  const sorting = { sortKey, sortDir, onSort: handleSort };
  const header = (column: SortKey, align: "left" | "right") => (
    <SortHeader
      column={column}
      label={SORT_LABEL[column]}
      align={align}
      {...sorting}
    />
  );

  return (
    <div className="card-soft rounded-xl border border-ink/10">
      <MarketFilters
        markets={markets}
        venueNames={venueNames}
        filters={filters}
        onChange={(next) => setFilters((f) => ({ ...f, ...next }))}
      />
      <p role="status" className={STATUS_CLASS} style={MONO}>
        {shown.length} of {markets.length} symbols, sorted by{" "}
        {SORT_LABEL[sortKey]}, {sortDir}.
      </p>
      <section
        className="overflow-x-auto"
        aria-labelledby={captionId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scroll
        tabIndex={0}
      >
        <table className="w-full min-w-[900px] text-[12.5px]">
          <caption id={captionId} className="sr-only">
            Perp symbols across venues: venue count, open interest, 24h
            volume, mark price, funding range and tightest spread
          </caption>
          <thead>
            <tr className="bg-paper-soft/60 text-left">
              {header("symbol", "left")}
              {header("venues", "right")}
              {header("openInterest", "right")}
              {header("volume24h", "right")}
              <PlainHeader>Mark, median</PlainHeader>
              <PlainHeader>Funding 8h, low to high</PlainHeader>
              {header("spread", "right")}
            </tr>
          </thead>
          <tbody>
            {shown.map((m) => (
              <MarketRow key={m.slug} market={m} name={name} />
            ))}
          </tbody>
        </table>
      </section>
      {shown.length === 0 && (
        <p className="p-4 text-sm text-ink-soft">
          No symbol matches these filters. Clear the symbol search or pick
          every venue.
        </p>
      )}
    </div>
  );
}

function CoveredCell({
  total,
  listed,
}: {
  total: MarketSummary["openInterest"];
  listed: number;
}) {
  if (!total) {
    return <td className={`${NUM_CELL} ${FAINT}`}>not published</td>;
  }
  return (
    <td className={NUM_CELL}>
      {fmtUnit(total.usd, "usd")}
      {total.venueCount < listed && (
        <span className={SUB}>
          {total.venueCount} of {listed} venues
        </span>
      )}
    </td>
  );
}

function FundingCell({ funding }: { funding: MarketSummary["funding"] }) {
  if (!funding) {
    return <td className={`${NUM_CELL} ${FAINT}`}>no funding venue</td>;
  }
  const { low8hPct, high8hPct, lowAprPct, highAprPct } = funding;
  const single = funding.venueCount === 1;
  return (
    <td className={NUM_CELL}>
      {single
        ? fmtSignedPct(low8hPct)
        : `${fmtSignedPct(low8hPct)} to ${fmtSignedPct(high8hPct)}`}
      <span className={SUB}>
        {single
          ? `${fmtSignedPct(lowAprPct)} APR`
          : `${fmtSignedPct(lowAprPct)} to ${fmtSignedPct(highAprPct)} APR`}
      </span>
    </td>
  );
}

function MarketRow({
  market: m,
  name,
}: {
  market: MarketSummary;
  name: (venue: string) => string;
}) {
  const listed = m.venues.length;
  return (
    <tr className="border-t border-ink/5 hover:bg-paper-soft/40">
      <th scope="row" className="p-0 text-left font-normal">
        <Link href={perpMarketHref(m.slug)} className={SYMBOL_LINK}>
          {m.symbol}
        </Link>
      </th>
      <td className={NUM_CELL}>
        {listed}
        <span className={SUB}>
          {m.cexCount} CEX · {m.dexCount} DEX
        </span>
      </td>
      <CoveredCell total={m.openInterest} listed={listed} />
      <CoveredCell total={m.volume24h} listed={listed} />
      <td className={NUM_CELL}>{fmtPriceUsd(m.markUsd)}</td>
      <FundingCell funding={m.funding} />
      {m.tightestSpread ? (
        <td className={NUM_CELL}>
          {fmtUnit(m.tightestSpread.bps, "bp")}
          <span className={SUB}>{name(m.tightestSpread.venue)}</span>
        </td>
      ) : (
        <td className={`${NUM_CELL} ${FAINT}`}>no order book</td>
      )}
    </tr>
  );
}

"use client";

import { useId, useMemo, useState } from "react";
import { fmtSignedPct, fmtUnit } from "@/lib/format";
import type { OiSkewRow } from "@/lib/perp-screens/oi-skew";
import {
  fmtSideShare,
  oiSkewReading,
} from "@/lib/perp-screens/oi-skew-reading";
import {
  ALL_VENUES,
  matchesSkewFilters,
  SkewFilters,
  type SkewFilterState,
} from "@/components/perp-oi-skew-filters";

const PERCENT = 100;
const COLUMNS = 7;
const MONO = { fontFamily: "var(--font-mono, monospace)" };
const HEADER = [
  "px-3 py-2 text-[10.5px] font-medium uppercase tracking-wide",
  "text-ink-faint whitespace-nowrap",
].join(" ");
const NUM_CELL = "px-3 pt-2 text-right mono tabular-nums whitespace-nowrap";
const STATUS_CLASS =
  "px-3 sm:px-4 py-2 text-[11px] text-ink-faint border-b border-ink/8";
const READING = [
  "sticky left-3 max-w-[calc(100vw-4rem)] sm:max-w-none",
  "text-[12px] text-ink-soft leading-snug",
].join(" ");

function signedWholePct(fraction: number): string {
  const pct = Math.round(fraction * PERCENT);
  return `${pct > 0 ? "+" : ""}${pct}%`;
}

function holdingRate(aprPct: number | undefined): string {
  return aprPct === undefined ? "not available" : fmtSignedPct(aprPct);
}

function Header({
  children,
  align = "right",
}: {
  children: React.ReactNode;
  align?: "left" | "right";
}) {
  const side = align === "left" ? "text-left" : "text-right";
  return (
    <th scope="col" className={`${HEADER} ${side}`} style={MONO}>
      {children}
    </th>
  );
}

function LongShareBar({ longShare }: { longShare: number }) {
  return (
    <span
      aria-hidden="true"
      className="mt-1 block h-1.5 w-24 ml-auto rounded-full bg-ink/15"
    >
      <span
        className="block h-full rounded-full bg-teal-600"
        style={{ width: fmtSideShare(longShare) }}
      />
    </span>
  );
}

function SkewRow({ row, venue }: { row: OiSkewRow; venue: string }) {
  return (
    <>
      <tr className="border-t border-ink/5">
        <th scope="row" className="px-3 pt-2 text-left font-normal">
          <span className="font-medium text-ink">{row.symbol}</span>
          <span className="ml-1.5 text-ink">{venue}</span>
          <span className="block text-[11px] text-ink-faint">
            {row.venueSymbol}
          </span>
        </th>
        <td className={NUM_CELL}>
          {fmtSideShare(row.longShare)} / {fmtSideShare(1 - row.longShare)}
          <LongShareBar longShare={row.longShare} />
        </td>
        <td className={`${NUM_CELL} font-semibold text-ink`}>
          {signedWholePct(row.skew)}
        </td>
        <td className={NUM_CELL}>{fmtUnit(row.longUsd, "usd")}</td>
        <td className={NUM_CELL}>{fmtUnit(row.shortUsd, "usd")}</td>
        <td className={NUM_CELL}>{holdingRate(row.carry?.longAprPct)}</td>
        <td className={NUM_CELL}>{holdingRate(row.carry?.shortAprPct)}</td>
      </tr>
      <tr>
        <td colSpan={COLUMNS} className="px-3 pt-1 pb-2.5">
          <p className={READING}>{oiSkewReading(row, venue)}</p>
        </td>
      </tr>
    </>
  );
}

export function PerpOiSkewTable({
  rows,
  venueNames,
}: {
  rows: OiSkewRow[];
  venueNames: Record<string, string>;
}) {
  const [filters, setFilters] = useState<SkewFilterState>({
    query: "",
    venue: ALL_VENUES,
    minOpenUsd: 0,
  });
  const captionId = useId();
  const name = (venue: string) => venueNames[venue] ?? venue;
  const shown = useMemo(
    () => rows.filter((r) => matchesSkewFilters(r, filters)),
    [rows, filters],
  );

  return (
    <div className="card-soft rounded-xl border border-ink/10">
      <SkewFilters
        rows={rows}
        filters={filters}
        venueName={name}
        onChange={(next) => setFilters((f) => ({ ...f, ...next }))}
      />
      <p role="status" className={STATUS_CLASS} style={MONO}>
        {shown.length} of {rows.length} markets, most lopsided first.
      </p>
      <section
        className="overflow-x-auto"
        aria-labelledby={captionId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scroll
        tabIndex={0}
      >
        <table className="w-full min-w-[820px] text-[12.5px]">
          <caption id={captionId} className="sr-only">
            Open interest split per pool market, most lopsided first, with what
            each side pays a year to hold
          </caption>
          <thead>
            <tr className="bg-paper-soft/60">
              <Header align="left">Market</Header>
              <Header>Long / short</Header>
              <Header>Skew</Header>
              <Header>Long open</Header>
              <Header>Short open</Header>
              <Header>Long pays, APR</Header>
              <Header>Short pays, APR</Header>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <SkewRow
                key={`${row.venue}:${row.venueSymbol}`}
                row={row}
                venue={name(row.venue)}
              />
            ))}
          </tbody>
        </table>
      </section>
      {shown.length === 0 && (
        <p className="p-4 text-sm text-ink-soft">
          No market matches these filters. Clear the symbol search, pick all
          pool venues or lower the open interest.
        </p>
      )}
    </div>
  );
}

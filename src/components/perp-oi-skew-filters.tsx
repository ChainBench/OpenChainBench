"use client";

import { useId } from "react";
import type { OiSkewRow } from "@/lib/perp-screens/oi-skew";

export type SkewFilterState = {
  query: string;
  venue: string;
  minOpenUsd: number;
};

export const ALL_VENUES = "all";

const MIN_OPEN_OPTIONS: readonly { usd: number; label: string }[] = [
  { usd: 0, label: "Any size" },
  { usd: 500_000, label: "$500K or more" },
  { usd: 1_000_000, label: "$1M or more" },
  { usd: 5_000_000, label: "$5M or more" },
  { usd: 10_000_000, label: "$10M or more" },
];

const GRID =
  "p-3 sm:p-4 border-b border-ink/8 grid gap-3 grid-cols-1 sm:grid-cols-3";
const FIELD = "flex flex-col gap-1 text-[12px] text-ink-soft";
const CONTROL = [
  "min-h-11 sm:min-h-9 text-[12.5px] px-3 py-1.5 rounded-md",
  "border border-ink/15 bg-paper focus:outline-none",
  "focus-visible:ring-2 focus-visible:ring-teal-500/40",
].join(" ");

export function matchesSkewFilters(
  row: OiSkewRow,
  f: SkewFilterState,
): boolean {
  const needle = f.query.trim().toLowerCase();
  return (
    (!needle || row.symbol.toLowerCase().includes(needle)) &&
    (f.venue === ALL_VENUES || row.venue === f.venue) &&
    row.longUsd + row.shortUsd >= f.minOpenUsd
  );
}

export function SkewFilters({
  rows,
  filters,
  venueName,
  onChange,
}: {
  rows: OiSkewRow[];
  filters: SkewFilterState;
  venueName: (venue: string) => string;
  onChange: (next: Partial<SkewFilterState>) => void;
}) {
  const ids = useId();
  const venues = [...new Set(rows.map((r) => r.venue))].sort();
  const marketCount = (venue: string) =>
    rows.filter((r) => r.venue === venue).length;

  return (
    <div className={GRID}>
      <label className={FIELD} htmlFor={`${ids}-q`}>
        Symbol
        <input
          id={`${ids}-q`}
          type="search"
          value={filters.query}
          onChange={(e) => onChange({ query: e.target.value })}
          placeholder="BTC, SOL…"
          autoComplete="off"
          className={CONTROL}
        />
      </label>
      <label className={FIELD} htmlFor={`${ids}-venue`}>
        Venue
        <select
          id={`${ids}-venue`}
          value={filters.venue}
          onChange={(e) => onChange({ venue: e.target.value })}
          className={CONTROL}
        >
          <option value={ALL_VENUES}>All pool venues ({rows.length})</option>
          {venues.map((v) => (
            <option key={v} value={v}>
              {venueName(v)} ({marketCount(v)})
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD} htmlFor={`${ids}-open`}>
        Open interest, long plus short
        <select
          id={`${ids}-open`}
          value={filters.minOpenUsd}
          onChange={(e) => onChange({ minOpenUsd: Number(e.target.value) })}
          className={CONTROL}
        >
          {MIN_OPEN_OPTIONS.map((o) => (
            <option key={o.usd} value={o.usd}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

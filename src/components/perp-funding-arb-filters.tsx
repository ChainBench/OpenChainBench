"use client";

import { useId } from "react";
import type { FundingArbRow, PairType } from "@/lib/perp-screens/funding-arb";

export type ArbFilterState = {
  query: string;
  pair: PairType | "all";
  minVenues: number;
  minApr: string;
};

export const PAIR_LABEL: Record<PairType, string> = {
  "cex-cex": "CEX × CEX",
  "cex-dex": "CEX × DEX",
  "dex-dex": "DEX × DEX",
};

const PAIR_TYPES: readonly PairType[] = ["cex-cex", "cex-dex", "dex-dex"];

const GRID =
  "p-3 sm:p-4 border-b border-ink/8 grid gap-3 grid-cols-2 sm:grid-cols-4";
const FIELD = "flex flex-col gap-1 text-[12px] text-ink-soft";
const CONTROL = [
  "min-h-9 text-[12.5px] px-3 py-1.5 rounded-md border border-ink/15",
  "bg-paper focus:outline-none focus-visible:ring-2",
  "focus-visible:ring-teal-500/40",
].join(" ");

export function matchesArbFilters(
  row: FundingArbRow,
  f: ArbFilterState,
): boolean {
  const needle = f.query.trim().toLowerCase();
  const minApr = Number.parseFloat(f.minApr);
  return (
    (!needle || row.symbol.toLowerCase().includes(needle)) &&
    (f.pair === "all" || row.pairType === f.pair) &&
    row.venueCount >= f.minVenues &&
    (Number.isNaN(minApr) || row.grossAprPct >= minApr)
  );
}

export function ArbFilters({
  rows,
  filters,
  onChange,
}: {
  rows: FundingArbRow[];
  filters: ArbFilterState;
  onChange: (next: Partial<ArbFilterState>) => void;
}) {
  const ids = useId();
  const maxVenues = Math.max(2, ...rows.map((r) => r.venueCount));
  const venueOptions = Array.from(
    { length: maxVenues - 1 },
    (_, i) => i + 2,
  );
  const pairCount = (pair: PairType) =>
    rows.filter((r) => r.pairType === pair).length;

  return (
    <div className={GRID}>
      <label className={FIELD} htmlFor={`${ids}-q`}>
        Symbol
        <input
          id={`${ids}-q`}
          type="search"
          value={filters.query}
          onChange={(e) => onChange({ query: e.target.value })}
          placeholder="BTC, PEPE…"
          autoComplete="off"
          className={CONTROL}
        />
      </label>
      <label className={FIELD} htmlFor={`${ids}-pair`}>
        Pair type
        <select
          id={`${ids}-pair`}
          value={filters.pair}
          onChange={(e) =>
            onChange({
              pair: PAIR_TYPES.find((p) => p === e.target.value) ?? "all",
            })
          }
          className={CONTROL}
        >
          <option value="all">All pairs ({rows.length})</option>
          {PAIR_TYPES.map((p) => (
            <option key={p} value={p}>
              {PAIR_LABEL[p]} ({pairCount(p)})
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD} htmlFor={`${ids}-venues`}>
        Venues quoting
        <select
          id={`${ids}-venues`}
          value={filters.minVenues}
          onChange={(e) => onChange({ minVenues: Number(e.target.value) })}
          className={CONTROL}
        >
          {venueOptions.map((n) => (
            <option key={n} value={n}>
              {n} or more
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD} htmlFor={`${ids}-apr`}>
        Minimum gross APR, %
        <input
          id={`${ids}-apr`}
          type="number"
          inputMode="decimal"
          step="any"
          value={filters.minApr}
          onChange={(e) => onChange({ minApr: e.target.value })}
          placeholder="0"
          className={CONTROL}
        />
      </label>
    </div>
  );
}

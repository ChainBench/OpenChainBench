"use client";

import { useId } from "react";
import type { MarketSummary } from "@/lib/perp-screens/markets";

export type VenueMix = "all" | "both" | "cex-only" | "dex-only";

export type MarketFilterState = {
  query: string;
  venue: string;
  mix: VenueMix;
};

const MIX_LABEL: Record<VenueMix, string> = {
  all: "Any venue",
  both: "On a CEX and a DEX",
  "cex-only": "CEX only",
  "dex-only": "DEX only",
};

const MIXES: readonly VenueMix[] = ["all", "both", "cex-only", "dex-only"];

const GRID =
  "p-3 sm:p-4 border-b border-ink/8 grid gap-3 grid-cols-1 sm:grid-cols-3";
const FIELD = "flex flex-col gap-1 text-[12px] text-ink-soft";
const CONTROL = [
  "min-h-9 text-[12.5px] px-3 py-1.5 rounded-md border border-ink/15",
  "bg-paper focus:outline-none focus-visible:ring-2",
  "focus-visible:ring-teal-500/40",
].join(" ");

function matchesMix(m: MarketSummary, mix: VenueMix): boolean {
  if (mix === "both") return m.cexCount > 0 && m.dexCount > 0;
  if (mix === "cex-only") return m.dexCount === 0;
  if (mix === "dex-only") return m.cexCount === 0;
  return true;
}

function matchesQuery(m: MarketSummary, needle: string): boolean {
  if (!needle || m.slug.includes(needle)) return true;
  return m.aliases?.some((alias) => alias.includes(needle)) ?? false;
}

export function matchesMarketFilters(
  m: MarketSummary,
  f: MarketFilterState,
): boolean {
  return (
    matchesQuery(m, f.query.trim().toLowerCase()) &&
    (f.venue === "all" || m.venues.includes(f.venue)) &&
    matchesMix(m, f.mix)
  );
}

export function MarketFilters({
  markets,
  venueNames,
  filters,
  onChange,
}: {
  markets: MarketSummary[];
  venueNames: Record<string, string>;
  filters: MarketFilterState;
  onChange: (next: Partial<MarketFilterState>) => void;
}) {
  const ids = useId();
  const listings = (venue: string) =>
    markets.filter((m) => m.venues.includes(venue)).length;
  const venues = Object.keys(venueNames).sort((a, b) =>
    venueNames[a].localeCompare(venueNames[b], "en"),
  );
  const mixCount = (mix: VenueMix) =>
    markets.filter((m) => matchesMix(m, mix)).length;

  return (
    <div className={GRID}>
      <label className={FIELD} htmlFor={`${ids}-q`}>
        Symbol
        <input
          id={`${ids}-q`}
          type="search"
          value={filters.query}
          onChange={(e) => onChange({ query: e.target.value })}
          placeholder="BTC, HYPE…"
          autoComplete="off"
          className={CONTROL}
        />
      </label>
      <label className={FIELD} htmlFor={`${ids}-venue`}>
        Listed on
        <select
          id={`${ids}-venue`}
          value={filters.venue}
          onChange={(e) => onChange({ venue: e.target.value })}
          className={CONTROL}
        >
          <option value="all">Every venue ({markets.length})</option>
          {venues.map((v) => (
            <option key={v} value={v}>
              {venueNames[v]} ({listings(v)})
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD} htmlFor={`${ids}-mix`}>
        Venue kind
        <select
          id={`${ids}-mix`}
          value={filters.mix}
          onChange={(e) =>
            onChange({ mix: MIXES.find((m) => m === e.target.value) ?? "all" })
          }
          className={CONTROL}
        >
          {MIXES.map((m) => (
            <option key={m} value={m}>
              {MIX_LABEL[m]} ({mixCount(m)})
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

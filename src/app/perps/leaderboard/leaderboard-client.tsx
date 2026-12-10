"use client";

import { useMemo, useState } from "react";
import { ProviderLogo } from "@/components/provider-logo";
import {
  PERP_WINDOWS,
  type PerpTraderRow,
  type PerpTradersBoard,
  type PerpWindow,
} from "@/types/perp-traders";
import { venueExplorerUrl } from "./venue-links";

const BASIS_TAG: Record<string, string | null> = {
  account: "account value",
  realized: "realized",
  mtm: null,
};

const WINDOW_LABEL: Record<PerpWindow, string> = {
  "24h": "Daily",
  "7d": "Weekly",
  "30d": "Monthly",
};

const NAMESPACE_TAG: Record<string, string | null> = {
  evm: null,
  solana: "SOL",
  dydx: "dYdX",
};

const PAGE = 100;

function fmtUsd(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "n/a";
  const neg = v < 0;
  const a = Math.abs(v);
  let s: string;
  if (a >= 1e9) s = `$${(a / 1e9).toFixed(2)}B`;
  else if (a >= 1e6) s = `$${(a / 1e6).toFixed(2)}M`;
  else if (a >= 1e3) s = `$${(a / 1e3).toFixed(1)}K`;
  else s = `$${a.toFixed(0)}`;
  return neg ? `−${s}` : s;
}

function fmtPct(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "n/a";
  return `${v >= 0 ? "+" : "−"}${(Math.abs(v) * 100).toFixed(1)}%`;
}

function shortAddr(a: string): string {
  return a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

export function LeaderboardClient({ board }: { board: PerpTradersBoard }) {
  const [win, setWin] = useState<PerpWindow>("24h");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(PAGE);

  const toggle = (slug: string) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (next.has(slug)) next.delete(slug);
      else next.add(slug);
      return next;
    });

  const ranked = useMemo(() => {
    return board.rows
      .filter(
        (r) =>
          !off.has(r.venue) &&
          (r.volume[win] ?? 0) > 0 &&
          r.pnl[win] !== undefined,
      )
      .sort((a, b) => (b.pnl[win] as number) - (a.pnl[win] as number));
  }, [board.rows, off, win]);

  const shown = ranked.slice(0, limit);

  if (board.venues.length === 0) {
    return (
      <div className="mt-10 card-soft rounded-xl py-12 text-center text-ink-muted text-sm">
        No venue answered on this run. The board reads each venue&apos;s live
        API; it shows nothing rather than zeros when every source is
        unreachable. Refresh in a minute.
      </div>
    );
  }

  return (
    <div className="mt-10">
      {/* Controls: window tabs + per-venue toggles */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-1" role="tablist" aria-label="Time window">
          {PERP_WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              role="tab"
              aria-selected={win === w}
              onClick={() => {
                setWin(w);
                setLimit(PAGE);
              }}
              className={`px-3.5 py-2 text-sm font-sans border-b-2 transition-colors ${
                win === w
                  ? "border-accent text-ink font-medium"
                  : "border-transparent text-ink-muted hover:text-ink-soft"
              }`}
            >
              {WINDOW_LABEL[w]}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {board.venues.map((v) => {
            const on = !off.has(v.slug);
            return (
              <label
                key={v.slug}
                className="flex items-center gap-1.5 text-sm text-ink-soft cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(v.slug)}
                  style={{ accentColor: "var(--color-ink)" }}
                />
                <ProviderLogo slug={v.slug} name={v.name} size={16} />
                <span className={on ? "" : "line-through text-ink-faint"}>
                  {v.name}
                </span>
              </label>
            );
          })}
        </div>
      </div>

      {/* Table */}
      <div className="mt-5 overflow-x-auto card-soft rounded-xl">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left">
              {["#", "Trader", "From", `PnL ${WINDOW_LABEL[win].toLowerCase()}`, "Volume", "Venue ROI", "Equity"].map(
                (h) => (
                  <th
                    key={h}
                    className="font-sans text-[10px] uppercase tracking-[0.15em] text-ink-faint font-medium px-4 py-3 whitespace-nowrap"
                  >
                    {h}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <Row key={`${r.venue}:${r.address}`} row={r} rank={i + 1} win={win} />
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between text-xs text-ink-muted">
        <span>
          {ranked.length.toLocaleString("en-US")} traders with volume in this
          window across {board.venues.length - off.size} venue
          {board.venues.length - off.size === 1 ? "" : "s"}.
        </span>
        {limit < ranked.length && (
          <button
            type="button"
            onClick={() => setLimit((l) => l + PAGE)}
            className="lnk text-ink-soft"
          >
            Show more
          </button>
        )}
      </div>
    </div>
  );
}

function Row({
  row,
  rank,
  win,
}: {
  row: PerpTraderRow;
  rank: number;
  win: PerpWindow;
}) {
  const pnl = row.pnl[win];
  const pnlColor =
    pnl === undefined
      ? "text-ink-faint"
      : pnl >= 0
        ? "text-[var(--color-good)]"
        : "text-[var(--color-bad)]";
  const nsTag = NAMESPACE_TAG[row.namespace];
  const basisTag = BASIS_TAG[row.basis];
  const addrUrl = venueExplorerUrl(row.venue, row.address, row.namespace);
  return (
    <tr className="border-t border-rule hover:bg-[var(--color-surface)]">
      <td className="px-4 py-2.5 font-sans tabular text-xs text-ink-faint">{rank}</td>
      <td className="px-4 py-2.5 whitespace-nowrap">
        {addrUrl ? (
          <a
            href={addrUrl}
            title={row.address}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono text-[13px] text-ink underline decoration-dotted underline-offset-2 hover:decoration-solid"
          >
            {shortAddr(row.address)}
          </a>
        ) : (
          <span className="font-mono text-[13px] text-ink" title={row.address}>
            {shortAddr(row.address)}
          </span>
        )}
        {row.username ? (
          <span className="ml-2 text-xs text-ink-muted">{" "}{row.username}</span>
        ) : null}
      </td>
      <td className="px-4 py-2.5 whitespace-nowrap">
        <span className="inline-flex items-center gap-1.5">
          <ProviderLogo slug={row.venue} name={row.venueName} size={16} />
          <span className="text-ink-soft">{row.venueName}</span>
          {nsTag && (
            <span className="font-sans text-[9px] uppercase tracking-[0.1em] text-ink-faint border border-rule rounded px-1 py-0.5">
              {nsTag}
            </span>
          )}
          {basisTag && (
            <span className="font-sans text-[9px] uppercase tracking-[0.1em] text-ink-faint">
              {basisTag}
            </span>
          )}
        </span>
      </td>
      <td className={`px-4 py-2.5 whitespace-nowrap tabular font-medium ${pnlColor}`}>
        {fmtUsd(pnl)}
      </td>
      <td className="px-4 py-2.5 whitespace-nowrap tabular text-ink-soft">
        {fmtUsd(row.volume[win])}
      </td>
      <td className="px-4 py-2.5 whitespace-nowrap tabular text-ink-muted">
        {fmtPct(row.roi[win])}
      </td>
      <td className="px-4 py-2.5 whitespace-nowrap tabular text-ink-muted">
        {fmtUsd(row.equity)}
      </td>
    </tr>
  );
}

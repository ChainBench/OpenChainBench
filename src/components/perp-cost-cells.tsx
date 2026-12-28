import { ProviderLogo } from "@/components/provider-logo";
import { VenueSiteLink } from "@/components/venue-site-link";
import type { CostRow } from "@/lib/perp-cost-model";

export function usd(value: number): string {
  const magnitude = Math.abs(value);
  const digits = magnitude < 100 ? 2 : 0;
  return `${value < 0 ? "-" : ""}$${magnitude.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  })}`;
}

const CENTS_BELOW_USD = 10_000;

function dollars(value: number, digits: number): string {
  return `${value < 0 ? "-" : ""}$${Math.abs(value).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function roundTo(value: number, digits: number): number {
  return Math.round(value * 10 ** digits) / 10 ** digits;
}

function centsDigits(value: number): number {
  return Math.abs(roundTo(value, 2)) < CENTS_BELOW_USD ? 2 : 0;
}

export function usdCents(value: number): string {
  const digits = centsDigits(value);
  return dollars(roundTo(value, digits), digits);
}

export function centsApart(a: number, b: number): number {
  return roundTo(roundTo(a, 2) - roundTo(b, 2), 2);
}

export function versusNext(
  cheapestUsd: number,
  nextUsd: number,
): { gap: string; verdict: "same cost as" | "cheaper than" } {
  const gapUsd = centsApart(nextUsd, cheapestUsd);
  return { gap: usdCents(gapUsd), verdict: gapUsd === 0 ? "same cost as" : "cheaper than" };
}

export function costBreakdown(row: CostRow): string | null {
  if (row.openLeg <= 0) return null;
  const digits = centsDigits(row.cost);
  const parts = (
    [
      [row.openLeg, "open"],
      [row.closeLeg, "close"],
      [row.onGainUsd, "of the gain"],
      [row.overCapUsd, "over the profit cap"],
    ] as const
  )
    .map(([value, label]) => ({ value: roundTo(value, digits), label }))
    .filter((part) => part.value > 0);
  if (parts.length < 2) return null;
  const others = parts.slice(0, -1).reduce((sum, part) => sum + part.value, 0);
  const last = { ...parts[parts.length - 1], value: roundTo(roundTo(row.cost, digits) - others, digits) };
  if (last.value <= 0) return null;
  return [...parts.slice(0, -1), last]
    .map((part) => `${dollars(part.value, digits)} ${part.label}`)
    .join(" + ");
}

export function pct(value: number, digits = 2): string {
  return `${value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}%`;
}

export function bps(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function marginPct(value: number): string {
  const rounded = Number(value.toFixed(1));
  return pct(rounded, Number.isInteger(rounded) ? 0 : 1);
}

export function movePct(move: number): string {
  const percent = move * 100;
  return pct(percent, percent >= 0.001 ? 3 : 4);
}

const TH_BASE =
  "px-3 py-2.5 font-sans text-[10px] uppercase tracking-[0.12em] text-ink-faint font-medium whitespace-nowrap";

export const TH = `${TH_BASE} text-right`;

export const TH_LEFT = `${TH_BASE} text-left`;

export const TD = "px-3 py-3 text-right font-mono text-xs tabular-nums text-ink-soft";

const TAG =
  "inline-block rounded border border-rule px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.08em] text-ink-faint";

export function RankCell({ rank }: { rank: number }) {
  return <td className="px-3 py-3 font-mono text-[11px] text-ink-faint">{rank}</td>;
}

export function Figure({
  k,
  v,
  s,
  tone,
}: {
  k: string;
  v: string;
  s: string;
  tone?: "good" | "bad";
}) {
  return (
    <div>
      <dt className="font-sans text-[10px] uppercase tracking-[0.14em] text-ink-faint">{k}</dt>
      <dd
        className={`font-mono text-lg font-semibold tabular-nums ${
          tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-ink"
        }`}
      >
        {v}
      </dd>
      <dd className="text-xs text-ink-faint">{s}</dd>
    </div>
  );
}

/**
 * Logo, name, what sets this product apart, and where it trades. `compact`
 * drops the chain and execution tags for the second table, which lists the
 * same venues a screen below and does not need to repeat them.
 */
export function VenueCell({
  row,
  muted = false,
  compact = false,
}: {
  row: CostRow;
  muted?: boolean;
  compact?: boolean;
}) {
  const { venue } = row;
  return (
    <div className={`flex items-center gap-2.5 ${muted ? "opacity-70" : ""}`}>
      <ProviderLogo slug={venue.logoKey} name={venue.name} size={compact ? 22 : 26} />
      <div className="min-w-0">
        <p className="font-sans text-sm font-medium text-ink">
          <VenueSiteLink slug={venue.logoKey}>{venue.name}</VenueSiteLink>
          {venue.sub && (
            <span className="ml-1.5 font-mono text-[11px] font-normal text-ink-faint">
              {venue.sub}
            </span>
          )}
        </p>
        {!compact && (
          <p className="mt-0.5 flex flex-wrap items-center gap-1">
            <span className={TAG}>{venue.chain}</span>
            <span className={TAG}>{venue.execution}</span>
          </p>
        )}
      </div>
    </div>
  );
}

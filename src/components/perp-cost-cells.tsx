import { OutboundLink } from "@/components/outbound-link";
import { ProviderLogo } from "@/components/provider-logo";
import { getProviderRegistry, safeRegistryURL } from "@/data/provider-registry";
import type { CostRow } from "@/lib/perp-cost-model";

export function usd(value: number): string {
  const magnitude = Math.abs(value);
  const digits = magnitude < 100 ? 2 : 0;
  return `${value < 0 ? "-" : ""}$${magnitude.toLocaleString("en-US", {
    maximumFractionDigits: digits,
  })}`;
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

export function ranksOf(rows: readonly CostRow[]): (number | null)[] {
  let next = 0;
  return rows.map((row) => {
    if (row.venue.lowerBound) return null;
    next += 1;
    return next;
  });
}

export function RankCell({ rank }: { rank: number | null }) {
  return (
    <td className="px-3 py-3 font-mono text-[11px] text-ink-faint">
      {rank ?? (
        <>
          <span aria-hidden="true">—</span>
          <span className="sr-only">not ranked</span>
        </>
      )}
    </td>
  );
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
  const site = safeRegistryURL(getProviderRegistry(venue.logoKey)?.url);
  return (
    <div className={`flex items-center gap-2.5 ${muted ? "opacity-70" : ""}`}>
      <ProviderLogo slug={venue.logoKey} name={venue.name} size={compact ? 22 : 26} />
      <div className="min-w-0">
        <p className="font-sans text-sm font-medium text-ink">
          {site ? (
            <OutboundLink
              href={site}
              target="_blank"
              className="hover:underline"
            >
              {venue.name}
            </OutboundLink>
          ) : (
            venue.name
          )}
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

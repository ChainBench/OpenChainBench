import { leaders, measuredRows, rankedFirst, rankedSlugs } from "@/lib/citation";
import { fmtUnit } from "@/lib/format";
import { nounFor } from "@/lib/row-noun";
import { rankedRows } from "@/lib/stats";
import { isMedianHeadline, valueQualifier } from "@/lib/value-window";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

export type Board = {
  rows: ProviderResult[];
  rankOf: (slug: string) => number | null;
  rankedCount: number;
  leads: (slug: string) => boolean;
};

export function readBoard(b: Benchmark): Board {
  const ranked = rankedSlugs(b);
  const best = new Set(leaders(b).map((l) => l.slug));
  const rows = rankedFirst(
    [...rankedRows(measuredRows(b))].sort((a, c) =>
      b.higherIsBetter ? c.ms.p50 - a.ms.p50 : a.ms.p50 - c.ms.p50,
    ),
    ranked,
  );
  const order = rows.filter((r) => ranked.has(r.slug)).map((r) => r.slug);
  return {
    rows,
    rankOf: (slug) => (ranked.has(slug) ? order.indexOf(slug) + 1 : null),
    rankedCount: order.length,
    leads: (slug) => best.has(slug),
  };
}

export function rankText(board: Board, row: ProviderResult): string {
  const rank = board.rankOf(row.slug);
  return rank ? `#${rank}` : (row.unrankedLabel ?? "Not ranked");
}

function isGauge(b: Benchmark): boolean {
  const rows = rankedRows(measuredRows(b));
  return (
    rows.length > 0 && rows.every((r) => r.ms.p99 === r.ms.p50 && r.ms.p90 === r.ms.p50)
  );
}

function readsP50(b: Benchmark): boolean {
  if (isGauge(b)) return false;
  if (!b.ledgerColumns) return isMedianHeadline(b);
  const headline = b.ledgerColumns.find((c) => c.slot === "p50");
  return headline !== undefined && /\b(p50|median)\b/i.test(headline.label);
}

export function figureKind(b: Benchmark): string {
  const window = b.window ?? "24h";
  if (readsP50(b)) return `${window} median (p50)`;
  return isMedianHeadline(b) ? window : valueQualifier(b).replace(/ avg$/, " average");
}

export type Tail = { label: string; value: (row: ProviderResult) => string };

export function tailColumn(b: Benchmark): Tail | null {
  if (isGauge(b)) return null;
  const column = b.ledgerColumns
    ? b.ledgerColumns.find((c) => c.slot === "p99")
    : { label: "p99", unit: b.unit };
  if (!column) return null;
  const unit = column.unit ?? b.unit;
  return { label: column.label, value: (row) => fmtUnit(row.ms.p99, unit) };
}

export function showing(b: Benchmark, shown: number, total: number): string | null {
  return shown < total ? `Top ${shown} of ${total} ${nounFor(b, total)}` : null;
}

export type BarSpan = { start: number; length: number; reversed: boolean };

export function barSpans(values: number[]): BarSpan[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const range = high - low || 1;
  const allLosses = high === 0;
  return values.map((value) => ({
    start: allLosses ? 0 : (Math.min(0, value) - low) / range,
    length: Math.abs(value) / range,
    reversed: value < 0 && !allLosses,
  }));
}

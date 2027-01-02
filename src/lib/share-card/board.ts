import {
  declaredHeading,
  leaders,
  measuredRows,
  notRankedHeading,
  rankedFirst,
  rankedSlugs,
} from "@/lib/citation";
import { fmtUnit } from "@/lib/format";
import { nounFor } from "@/lib/row-noun";
import { sharedRank } from "@/lib/shared-rank";
import { rankedRows } from "@/lib/stats";
import { isMedianHeadline, valueQualifier } from "@/lib/value-window";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

export type Board = {
  rows: ProviderResult[];
  rankOf: (slug: string) => number | null;
  rankedCount: number;
  leads: (slug: string) => boolean;
};

const figureOf = (b: Benchmark, row: ProviderResult) =>
  fmtUnit(row.ms.p50, b.unit);

export function readBoard(b: Benchmark): Board {
  const ranked = rankedSlugs(b);
  const best = new Set(leaders(b).map((l) => l.slug));
  const rows = rankedFirst(
    [...rankedRows(measuredRows(b))].sort((a, c) =>
      b.higherIsBetter ? c.ms.p50 - a.ms.p50 : a.ms.p50 - c.ms.p50,
    ),
    ranked,
  );
  const placed = rows.filter((r) => ranked.has(r.slug));
  const figures = placed.map((r) => figureOf(b, r));
  const ranks = new Map(
    placed.map((r, at) => [r.slug, sharedRank(figures, at)]),
  );
  return {
    rows,
    rankOf: (slug) => ranks.get(slug) ?? null,
    rankedCount: placed.length,
    leads: (slug) => best.has(slug),
  };
}

export function betterOf(
  b: Benchmark,
  one: ProviderResult,
  two: ProviderResult,
): ProviderResult | null {
  if (figureOf(b, one) === figureOf(b, two)) return null;
  return one.ms.p50 > two.ms.p50 === b.higherIsBetter ? one : two;
}

export function rankText(board: Board, row: ProviderResult): string {
  const rank = board.rankOf(row.slug);
  return rank ? `#${rank}` : (row.unrankedLabel ?? "Not ranked");
}

const isDeclared = ({ unrankedLabel }: ProviderResult) =>
  unrankedLabel !== undefined && unrankedLabel !== "Provisional";

export function unrankedCaption(rows: ProviderResult[]): string {
  const declared = rows.filter(isDeclared);
  const measured = rows.filter((r) => !isDeclared(r));
  return [
    measured.length > 0 && notRankedHeading(measured),
    declared.length > 0 &&
      declaredHeading(declared.map((r) => r.unrankedLabel ?? "")),
  ]
    .filter(Boolean)
    .join(" · ");
}

function isGauge(b: Benchmark): boolean {
  const rows = rankedRows(measuredRows(b));
  return (
    rows.length > 0 &&
    rows.every((r) => r.ms.p99 === r.ms.p50 && r.ms.p90 === r.ms.p50)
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
  return isMedianHeadline(b)
    ? window
    : valueQualifier(b).replace(/ avg$/, " average");
}

type Tail = { label: string; value: (row: ProviderResult) => string };

export function tailColumn(b: Benchmark): Tail | null {
  if (isGauge(b)) return null;
  const column = b.ledgerColumns
    ? b.ledgerColumns.find((c) => c.slot === "p99")
    : { label: "p99", unit: b.unit };
  if (!column) return null;
  const unit = column.unit ?? b.unit;
  return { label: column.label, value: (row) => fmtUnit(row.ms.p99, unit) };
}

export function samplesText(count: number): string {
  return `${Math.round(count).toLocaleString("en-US")} samples`;
}

export function showing(
  b: Benchmark,
  board: Board,
  shown: ProviderResult[],
  picked = false,
): string | null {
  const total = measuredRows(b).length;
  const count = shown.length;
  if (count === 0 || count >= total) return null;
  const isTop =
    count < board.rankedCount &&
    shown.every((row, at) => row.slug === board.rows[at].slug);
  if (isTop && !picked) {
    const noun = nounFor(b, board.rankedCount);
    return `Top ${count} of ${board.rankedCount} ranked ${noun}`;
  }
  const part = `${count} of ${total} ${nounFor(b, total)}`;
  return picked ? `${part}, selected` : part;
}

export const SHORTEST_BAR = 3;

type BarSpan = { start: number; length: number; reversed: boolean };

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

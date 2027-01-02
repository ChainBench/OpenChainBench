import { capitalized } from "@/lib/capitalized";
import { VIEW_DIMENSIONS, sliceLabel } from "@/lib/citation";
import type { Benchmark, MetricPanel } from "@/types/benchmark";

export const CARD_DIMENSIONS = [
  "chain",
  "region",
  "venue",
  "kind",
  "bucket",
  "tier",
] as const;
export type CardDimension = (typeof CARD_DIMENSIONS)[number];
export type CardFilters = Partial<Record<CardDimension, string>>;
export type DimensionOption = { value: string; label: string };

type Sliced = Pick<
  Benchmark,
  "dimensions" | "aggregateFilters" | "headlineSlice"
>;

const SINGLE_OPTION: readonly CardDimension[] = [...VIEW_DIMENSIONS, "tier"];

export function defaultOption(
  b: Sliced,
  dim: CardDimension,
): DimensionOption | null {
  const options = b.dimensions?.[dim] ?? [];
  const pinned = b.aggregateFilters?.[dim];
  const option = pinned
    ? options.find((o) => o.value === pinned)
    : options.find((_, at) => at === 0 && SINGLE_OPTION.includes(dim));
  const label = option && sliceLabel(option.label);
  return option && label ? { value: option.value, label } : null;
}

function panelSelects(
  panel: MetricPanel,
  dim: CardDimension,
  value: string,
): boolean {
  if (dim === "tier") return true;
  const selectors = panel.metric.match(/\{[^}]*\}/g) ?? [];
  return (
    selectors.length > 0 &&
    selectors.every((selector) =>
      selector
        .slice(1, -1)
        .split(",")
        .some((matcher) => matcher.trim() === `${dim}="${value}"`),
    )
  );
}

export function sliceLabels(
  b: Sliced,
  filters: CardFilters,
  panel: MetricPanel | null,
): string[] {
  const filtered = Object.keys(filters).length > 0;
  if (b.headlineSlice && !filtered && !panel) {
    return [capitalized(b.headlineSlice)];
  }
  return CARD_DIMENSIONS.flatMap((dim) => {
    const chosen = b.dimensions?.[dim]?.find((o) => o.value === filters[dim]);
    const option = chosen ?? defaultOption(b, dim);
    if (!option) return [];
    return panel && !panelSelects(panel, dim, option.value)
      ? []
      : [option.label];
  });
}

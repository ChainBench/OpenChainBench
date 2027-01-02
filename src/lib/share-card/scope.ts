import { capitalized } from "@/lib/capitalized";
import { sliceLabel } from "@/lib/citation";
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

export const ALL_VALUE = "all";

export function drawnByDefault(
  b: Pick<Benchmark, "dimensions" | "aggregateFilters">,
  dim: CardDimension,
): DimensionOption | undefined {
  const options = b.dimensions?.[dim] ?? [];
  const unfiltered = dim === "tier" ? options[0]?.value : ALL_VALUE;
  const value = b.aggregateFilters?.[dim] ?? unfiltered;
  return options.find((option) => option.value === value);
}

export function drawnName(
  b: Pick<Benchmark, "dimensions" | "aggregateFilters">,
  dim: CardDimension,
): string | null {
  const drawn = drawnByDefault(b, dim);
  return drawn ? sliceLabel(drawn.label) : null;
}

export function openedByPage(
  b: Pick<Benchmark, "dimensions" | "aggregateFilters">,
  dim: CardDimension,
): DimensionOption | undefined {
  return drawnByDefault(b, dim) ?? b.dimensions?.[dim]?.[0];
}

function panelSelects(
  panel: MetricPanel,
  dim: CardDimension,
  value: string,
): boolean {
  if (dim === "tier") return true;
  const narrowing = (panel.metric.match(/\{[^}]*\}/g) ?? [])
    .map((selector) =>
      selector
        .slice(1, -1)
        .split(",")
        .map((matcher) => matcher.trim()),
    )
    .filter((matchers) => !matchers.includes(`${dim}=~".*"`));
  return (
    narrowing.length > 0 &&
    narrowing.every((matchers) => matchers.includes(`${dim}="${value}"`))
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
    const option = chosen ?? drawnByDefault(b, dim);
    const label = option && sliceLabel(option.label);
    if (!label) return [];
    return panel && !panelSelects(panel, dim, option.value) ? [] : [label];
  });
}

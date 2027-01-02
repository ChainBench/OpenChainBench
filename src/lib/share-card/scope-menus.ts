import { tierInHash } from "@/lib/tier-hash";
import type { Benchmark } from "@/types/benchmark";
import {
  CARD_DIMENSIONS,
  defaultOption,
  type CardDimension,
  type CardFilters,
  type DimensionOption,
} from "./scope";

export const ALL_VALUE = "all";

const MENU_LABEL: Record<CardDimension, string> = {
  chain: "Chain",
  region: "Region",
  venue: "Venue",
  kind: "Kind",
  bucket: "Trade size",
  tier: "Access",
};

export type ScopeMenu = {
  dim: CardDimension;
  label: string;
  unset: string;
  options: DimensionOption[];
};

export function scopeMenus(
  b: Pick<Benchmark, "dimensions" | "dimensionLabels" | "aggregateFilters">,
): ScopeMenu[] {
  return CARD_DIMENSIONS.flatMap((dim) => {
    const unset = defaultOption(b, dim);
    const options = (b.dimensions?.[dim] ?? []).filter(
      ({ value }) => value !== ALL_VALUE && value !== unset?.value,
    );
    const label = b.dimensionLabels?.[dim] ?? MENU_LABEL[dim];
    return options.length > 0
      ? [{ dim, label, unset: unset?.label ?? "All", options }]
      : [];
  });
}

export function scopeInUrl(url: URL, menus: ScopeMenu[]): CardFilters {
  return Object.fromEntries(
    menus.flatMap(({ dim, options }) => {
      const asked =
        (dim === "tier" && tierInHash(url.hash)) || url.searchParams.get(dim);
      const option = options.find(({ value }) => value === asked);
      return option ? [[dim, option.value]] : [];
    }),
  );
}

import { sliceLabel } from "@/lib/citation";
import { tierInHash } from "@/lib/tier-hash";
import type { Benchmark } from "@/types/benchmark";
import {
  ALL_VALUE,
  CARD_DIMENSIONS,
  drawnByDefault,
  openedByPage,
  type CardDimension,
  type CardFilters,
  type DimensionOption,
} from "./scope";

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
  opensOn: string | undefined;
  options: DimensionOption[];
};

export function scopeMenus(
  b: Pick<Benchmark, "dimensions" | "dimensionLabels" | "aggregateFilters">,
): ScopeMenu[] {
  return CARD_DIMENSIONS.flatMap((dim) => {
    const drawn = drawnByDefault(b, dim);
    const options = (b.dimensions?.[dim] ?? []).filter(
      ({ value }) => value !== ALL_VALUE && value !== drawn?.value,
    );
    if (options.length === 0) return [];
    return [
      {
        dim,
        label: b.dimensionLabels?.[dim] ?? MENU_LABEL[dim],
        unset: (drawn && sliceLabel(drawn.label)) ?? "All",
        opensOn: openedByPage(b, dim)?.value,
        options,
      },
    ];
  });
}

export function scopeInUrl(url: URL, menus: ScopeMenu[]): CardFilters {
  return Object.fromEntries(
    menus.flatMap(({ dim, options, opensOn }) => {
      const asked =
        (dim === "tier" && tierInHash(url.hash)) || url.searchParams.get(dim);
      const option =
        options.find(({ value }) => value === asked) ??
        options.find(({ value }) => value === opensOn);
      return option ? [[dim, option.value]] : [];
    }),
  );
}

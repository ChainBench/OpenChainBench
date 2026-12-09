import { z } from "zod";

const GROWTH_MODE_FACTOR = 0.1;
const DEFAULT_DEPLOYER_FEE_SCALE = 1;

const hip3Asset = z.object({
  deployerFeeScale: z.coerce.number().nonnegative().optional(),
  growthMode: z.string().nullish(),
  isDelisted: z.boolean().optional(),
});

const assetCtx = z.object({ dayNtlVlm: z.coerce.number().nonnegative() });

const metaAndAssetCtxs = z.tuple([
  z.object({ universe: z.array(hip3Asset) }),
  z.array(assetCtx),
]);

type Hip3Asset = z.infer<typeof hip3Asset>;
type Market = { multiplier: number; volume: number };

function assetMultiplier(asset: Hip3Asset): number {
  const scale = asset.deployerFeeScale ?? DEFAULT_DEPLOYER_FEE_SCALE;
  const deployer = scale < 1 ? 1 + scale : 2 * scale;
  return asset.growthMode === "enabled"
    ? deployer * GROWTH_MODE_FACTOR
    : deployer;
}

export const HIP3_GROWTH_MODE_MULTIPLIER = assetMultiplier({ growthMode: "enabled" });

function volumeMedian(markets: ReadonlyArray<Market>): number {
  const sorted = [...markets].sort((a, b) => a.multiplier - b.multiplier);
  const totalVolume = sorted.reduce((sum, m) => sum + m.volume, 0);
  const weight = (m: Market) =>
    totalVolume > 0 ? m.volume / totalVolume : 1 / sorted.length;
  let cumulative = 0;
  for (const market of sorted) {
    cumulative += weight(market);
    if (cumulative >= 0.5) return market.multiplier;
  }
  return sorted[sorted.length - 1].multiplier;
}

function listedMarkets<A extends Hip3Asset>(
  universe: ReadonlyArray<A>,
  ctxs: ReadonlyArray<{ dayNtlVlm: number }>,
): Array<Market & { asset: A }> {
  return universe.flatMap((asset, i) =>
    asset.isDelisted
      ? []
      : [{
          asset,
          multiplier: assetMultiplier(asset),
          volume: ctxs[i]?.dayNtlVlm ?? 0,
        }],
  );
}

export function hip3FeeMultiplier(response: unknown): number | null {
  const parsed = metaAndAssetCtxs.safeParse(response);
  if (!parsed.success) return null;
  const [{ universe }, ctxs] = parsed.data;
  const listed = listedMarkets(universe, ctxs);
  if (listed.length === 0) return null;
  return volumeMedian(listed);
}

const namedMetaAndAssetCtxs = z.tuple([
  z.object({ universe: z.array(hip3Asset.extend({ name: z.string() })) }),
  z.array(assetCtx),
]);

export type Hip3Listing = { name: string; multiplier: number; volume: number };

export function hip3Listings(response: unknown): Hip3Listing[] | null {
  const parsed = namedMetaAndAssetCtxs.safeParse(response);
  if (!parsed.success) return null;
  const [{ universe }, ctxs] = parsed.data;
  return listedMarkets(universe, ctxs).map((m) => ({
    name: m.asset.name,
    multiplier: m.multiplier,
    volume: m.volume,
  }));
}

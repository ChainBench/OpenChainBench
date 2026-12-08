import { z } from "zod";

const GROWTH_MODE_FACTOR = 0.1;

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

function assetMultiplier(asset: Hip3Asset): number {
  const scale = asset.deployerFeeScale ?? 0;
  const deployer = scale < 1 ? 1 + scale : 2 * scale;
  return asset.growthMode === "enabled"
    ? deployer * GROWTH_MODE_FACTOR
    : deployer;
}

export function hip3FeeMultiplier(response: unknown): number | null {
  const parsed = metaAndAssetCtxs.safeParse(response);
  if (!parsed.success) return null;
  const [{ universe }, ctxs] = parsed.data;
  const listed = universe.flatMap((asset, i) =>
    asset.isDelisted
      ? []
      : [{ multiplier: assetMultiplier(asset), volume: ctxs[i]?.dayNtlVlm ?? 0 }],
  );
  if (listed.length === 0) return null;
  const totalVolume = listed.reduce((sum, a) => sum + a.volume, 0);
  const weight = (volume: number) =>
    totalVolume > 0 ? volume / totalVolume : 1 / listed.length;
  return listed.reduce((sum, a) => sum + a.multiplier * weight(a.volume), 0);
}

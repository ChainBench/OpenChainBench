import { unstable_cache } from "next/cache";
import {
  perpMarketsSnapshotUrl,
  readPerpMarketsSnapshot,
} from "@/lib/perp-markets/snapshot-source";
import {
  PERP_SCREEN_REVALIDATE_SEC,
  readScreen,
  readScreenBlob,
  type ScreenRead,
} from "@/lib/perp-screen-read";
import {
  buildOiSkewScreen,
  oiSkewScreenSchema,
  type OiSkewScreen,
} from "@/lib/perp-screens/oi-skew";

export const PERP_OI_SKEW_KEY = "perp-oi-skew";

export async function fetchPerpOiSkewFresh(
  now: Date = new Date(),
): Promise<OiSkewScreen> {
  const snapshot = await readPerpMarketsSnapshot(
    perpMarketsSnapshotUrl(process.env),
  );
  return buildOiSkewScreen({ snapshot, now });
}

const readOiSkewBlob = unstable_cache(
  () => readScreenBlob(PERP_OI_SKEW_KEY, oiSkewScreenSchema),
  ["perp-oi-skew-v2"],
  { revalidate: PERP_SCREEN_REVALIDATE_SEC, tags: ["perp-oi-skew"] },
);

export function fetchPerpOiSkew(
  now: Date = new Date(),
): Promise<ScreenRead<OiSkewScreen>> {
  return readScreen("perp-oi-skew", readOiSkewBlob, now);
}

import { unstable_cache } from "next/cache";
import { z } from "zod";
import { readCohortSnapshot } from "@/lib/cohort-snapshot";
import {
  perpMarketsSnapshotUrl,
  readPerpMarketsSnapshot,
} from "@/lib/perp-markets/snapshot-source";
import {
  buildOiSkewScreen,
  oiSkewScreenSchema,
  type OiSkewScreen,
} from "@/lib/perp-screens/oi-skew";

export const PERP_OI_SKEW_KEY = "perp-oi-skew";

type OiSkewBlobErrorCode = "missing" | "decode";

class OiSkewBlobError extends Error {
  readonly code: OiSkewBlobErrorCode;

  constructor(code: OiSkewBlobErrorCode, detail: string) {
    super(`perp-oi-skew blob ${code}: ${detail}`);
    this.name = "OiSkewBlobError";
    this.code = code;
  }
}

export type OiSkewRead =
  | { state: "ready"; screen: OiSkewScreen }
  | { state: "warming" }
  | { state: "error" };

export async function fetchPerpOiSkewFresh(
  now: Date = new Date(),
): Promise<OiSkewScreen> {
  const snapshot = await readPerpMarketsSnapshot(
    perpMarketsSnapshotUrl(process.env),
  );
  return buildOiSkewScreen({ snapshot, now });
}

const fetchPerpOiSkewCached = unstable_cache(
  async () => {
    const blob = await readCohortSnapshot<unknown>(PERP_OI_SKEW_KEY);
    if (!blob) throw new OiSkewBlobError("missing", "no recent blob");
    const parsed = oiSkewScreenSchema.safeParse(blob.data);
    if (!parsed.success) {
      const detail = z.prettifyError(parsed.error).slice(0, 500);
      throw new OiSkewBlobError("decode", detail);
    }
    return parsed.data;
  },
  ["perp-oi-skew-v1"],
  { revalidate: 300, tags: ["perp-oi-skew"] },
);

export async function fetchPerpOiSkew(): Promise<OiSkewRead> {
  try {
    return { state: "ready", screen: await fetchPerpOiSkewCached() };
  } catch (err) {
    if (err instanceof OiSkewBlobError && err.code === "missing") {
      return { state: "warming" };
    }
    // biome-ignore lint/suspicious/noConsole: server log at the read boundary
    console.error("[perp-oi-skew] page read failed", err);
    return { state: "error" };
  }
}

import { unstable_cache } from "next/cache";
import { Prometheus } from "@/lib/prometheus";
import { promUrl } from "@/lib/perp-stats";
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
  buildFundingArbScreen,
  COST_NOTIONAL_USD,
  fundingArbScreenSchema,
  type FundingArbScreen,
  type TradingCost,
} from "@/lib/perp-screens/funding-arb";

export const PERP_FUNDING_ARB_KEY = "perp-funding-arb";

const COST_TIER = `perp_fees_all_in_bps_tier{notional="${COST_NOTIONAL_USD}"}`;
const COST_QUERY = `avg_over_time(${COST_TIER}[24h])`;

async function readTradingCosts(): Promise<TradingCost[] | null> {
  const url = promUrl();
  if (!url) return null;
  try {
    const res = await new Prometheus(url).query(COST_QUERY);
    if (res.resultType !== "vector") return null;
    return res.result.flatMap((r) => {
      const allInBps = Number(r.value[1]);
      const { venue, chain } = r.metric;
      if (!venue || !chain || !Number.isFinite(allInBps)) return [];
      return [{ venue, symbol: chain, allInBps }];
    });
  } catch (err) {
    console.error("[perp-funding-arb] trading cost read failed", err);
    return null;
  }
}

export async function fetchPerpFundingArbFresh(
  now: Date = new Date(),
): Promise<FundingArbScreen> {
  const [snapshot, costs] = await Promise.all([
    readPerpMarketsSnapshot(perpMarketsSnapshotUrl(process.env)),
    readTradingCosts(),
  ]);
  return buildFundingArbScreen({ snapshot, costs, now });
}

const readFundingArbBlob = unstable_cache(
  () => readScreenBlob(PERP_FUNDING_ARB_KEY, fundingArbScreenSchema),
  ["perp-funding-arb-v2"],
  { revalidate: PERP_SCREEN_REVALIDATE_SEC, tags: ["perp-funding-arb"] },
);

export function fetchPerpFundingArb(
  now: Date = new Date(),
): Promise<ScreenRead<FundingArbScreen>> {
  return readScreen("perp-funding-arb", readFundingArbBlob, now);
}

import { entropyRate } from "./entropy";
import { gmxRate } from "./gmx";
import { hyperliquidRate } from "./hyperliquid";
import type { Market, MarketRate } from "./markets";
import { dydxRate, edgexRate, gainsRate, paradexRate } from "./venues";

export { GMX_MARKETS, gmxAverageRate } from "./gmx";
export { parseMarket } from "./markets";
export type { Market, MarketRate } from "./markets";

const CACHE_TTL_MS = 60 * 60 * 1000;

type Adapter = (market: Market) => Promise<MarketRate>;

const ADAPTERS: Readonly<Partial<Record<string, Adapter>>> = {
  hyperliquid: hyperliquidRate,
  gains: gainsRate,
  dydx: dydxRate,
  "gmx-v2": gmxRate,
  paradex: paradexRate,
  edgex: edgexRate,
  entropy: entropyRate,
};

const cache = new Map<string, { rate: MarketRate; at: number }>();

export async function marketRate(
  venue: string,
  market: Market,
): Promise<MarketRate> {
  const adapter = ADAPTERS[venue];
  if (!adapter) return { status: "unavailable", reason: "unsupported" };
  const key = `${venue}:${market}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.rate;
  try {
    const rate = await adapter(market);
    if (rate.status !== "unavailable") cache.set(key, { rate, at: Date.now() });
    return rate;
  } catch (err) {
    console.error("[fee-compare] market rate", venue, market, err);
    return { status: "unavailable", reason: "venue_unreachable" };
  }
}

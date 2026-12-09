import { Prometheus } from "@/lib/prometheus";
import { hyperliquidRate } from "./hyperliquid";
import type { ListedRate, Market, MarketRate } from "./markets";

export const ENTROPY_DEX = "io";
const BUILDER_FEE_QUERY =
  'hl_frontend_effective_fee_bps_v2{builder="entropy"}';

function allInRate(exchange: ListedRate, builderBps: number): ListedRate {
  return {
    ...exchange,
    takerBps: exchange.takerBps + builderBps,
    makerBps: exchange.makerBps + builderBps,
    live: false,
    source: `${exchange.source} plus EntropyIO's builder fee`,
  };
}

async function entropyBuilderFeeBps(): Promise<number | null> {
  const url = process.env.PROMETHEUS_URL?.trim();
  if (!url) return null;
  const bps = await new Prometheus(url).scalar(BUILDER_FEE_QUERY);
  return bps !== null && Number.isFinite(bps) && bps > 0 ? bps : null;
}

export async function entropyRate(market: Market): Promise<MarketRate> {
  const [exchange, builderBps] = await Promise.all([
    hyperliquidRate(market, ENTROPY_DEX),
    entropyBuilderFeeBps(),
  ]);
  if (exchange.status !== "listed") return exchange;
  if (builderBps === null) {
    return { status: "unavailable", reason: "builder_fee_unavailable" };
  }
  return allInRate(exchange, builderBps);
}

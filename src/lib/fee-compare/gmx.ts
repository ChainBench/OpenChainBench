import { z } from "zod";
import { postJson } from "./http";
import { BPS, type Market, type MarketRate, UNLISTED } from "./markets";

export const GMX_SUBSQUID =
  "https://gmx.squids.live/gmx-synthetics-arbitrum:prod/api/graphql";
const USD_DECIMALS = BigInt("1000000000000000000000000");
const USDC_DECIMALS = 1e6;
const MAX_PLAUSIBLE_RATE = 0.01;
const RECENT_TRADES = 50;
const USDC_COLLATERALS = [
  "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  "0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8",
];

export const GMX_MARKETS: Readonly<Record<string, string>> = {
  "0x47c031236e19d024b42f8AE6780E44A573170703": "BTC",
  "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336": "ETH",
  "0x09400D9DB990D5ed3f35D7be61DfAEB900Af03C9": "SOL",
  "0xC25cEf6061Cf5dE5eb761b50E4743c1F5D7E5407": "ARB",
  "0x7f1fa204bb700853D36994DA19F830b6Ad18d232": "LINK",
  "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4": "DOGE",
  "0xD9535bB5f58A1a75032416F2dFe7880C30575a41": "XRP",
};

type GmxTrade = { sizeDeltaUsd: string; positionFeeAmount: string };

const tradeActions = z.object({
  data: z.object({
    tradeActions: z.array(
      z.object({ sizeDeltaUsd: z.string(), positionFeeAmount: z.string() }),
    ),
  }),
});

export function gmxAverageRate(trades: ReadonlyArray<GmxTrade>): number | null {
  let fees = 0;
  let notional = 0;
  for (const t of trades) {
    const fee = Number(BigInt(t.positionFeeAmount)) / USDC_DECIMALS;
    const size =
      Number(BigInt(t.sizeDeltaUsd) / USD_DECIMALS) / USDC_DECIMALS;
    if (size <= 0 || fee / size > MAX_PLAUSIBLE_RATE) continue;
    fees += fee;
    notional += size;
  }
  return notional > 0 ? fees / notional : null;
}

export function marketAddress(market: Market): string | null {
  const entry = Object.entries(GMX_MARKETS).find(([, t]) => t === market);
  return entry?.[0] ?? null;
}

export function recentTradesQuery(address: string | null): string {
  const collaterals = USDC_COLLATERALS.map((c) => `"${c}"`).join(", ");
  const marketFilter = address === null ? "" : `marketAddress_eq: "${address}"`;
  return `{
    tradeActions(
      where: {
        ${marketFilter}
        positionFeeAmount_isNull: false
        sizeDeltaUsd_gt: "0"
        orderType_in: [2, 3, 4]
        initialCollateralTokenAddress_in: [${collaterals}]
      }
      orderBy: timestamp_DESC
      limit: ${RECENT_TRADES}
    ) { sizeDeltaUsd positionFeeAmount }
  }`;
}

export async function gmxRate(market: Market): Promise<MarketRate> {
  const address = marketAddress(market);
  if (address === null) return UNLISTED;
  const query = recentTradesQuery(address);
  const body = await postJson(GMX_SUBSQUID, { query }, tradeActions);
  const rate = gmxAverageRate(body.data.tradeActions);
  if (rate === null) throw new Error(`no recent GMX trades on ${market}`);
  return {
    status: "listed",
    symbol: `${market}/USD`,
    takerBps: rate * BPS,
    makerBps: rate * BPS,
    live: true,
    source: `the last ${RECENT_TRADES} GMX trades`,
  };
}

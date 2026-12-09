import { z } from "zod";
import { decimal, getJson, VenueHttpError } from "./http";
import {
  BPS,
  isoTicker,
  type Market,
  type MarketRate,
  UNLISTED,
} from "./markets";

export const GAINS_VARS_URL =
  "https://backend-arbitrum.gains.trade/trading-variables";
const GAINS_FEE_PRECISION = 1e12;
const DYDX_MARKETS_URL = "https://indexer.dydx.trade/v4/perpetualMarkets";
const DYDX_TIER0_TAKER_BPS = 5;
const DYDX_TIER0_MAKER_BPS = 1;
const PARADEX_MARKETS_URL = "https://api.prod.paradex.trade/v1/markets";
const EDGEX_META_URL =
  "https://edgex-prod-v2.edgex.exchange/api/v2/public/meta/getMetaData";
const HTTP_NOT_FOUND = 404;

const gainsVars = z.object({
  pairs: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      feeIndex: decimal.pipe(z.number().int().nonnegative()),
    }),
  ),
  fees: z.array(z.object({ totalPositionSizeFeeP: decimal })),
});

export async function gainsRate(market: Market): Promise<MarketRate> {
  const vars = await getJson(GAINS_VARS_URL, gainsVars);
  const ticker = isoTicker(market);
  const pair = vars.pairs.find((p) => p.from === ticker && p.to === "USD");
  if (!pair) return UNLISTED;
  const fee = vars.fees[pair.feeIndex];
  if (!fee) throw new Error(`Gains fee tier ${pair.feeIndex} missing`);
  const bps = (fee.totalPositionSizeFeeP / GAINS_FEE_PRECISION) * BPS;
  return {
    status: "listed",
    symbol: `${pair.from}/${pair.to}`,
    takerBps: bps,
    makerBps: bps,
    live: true,
    source: "Gains trading variables",
  };
}

const dydxMarkets = z.object({
  markets: z.record(z.string(), z.object({ status: z.string() })),
});

export async function dydxRate(market: Market): Promise<MarketRate> {
  const { markets } = await getJson(DYDX_MARKETS_URL, dydxMarkets);
  const ticker = `${market}-USD`;
  if (markets[ticker]?.status !== "ACTIVE") return UNLISTED;
  return {
    status: "listed",
    symbol: ticker,
    takerBps: DYDX_TIER0_TAKER_BPS,
    makerBps: DYDX_TIER0_MAKER_BPS,
    live: false,
    source: "dYdX tier-0 fee schedule",
  };
}

const paradexFee = z.object({ fee: decimal });
const paradexMarkets = z.object({
  results: z.array(
    z.object({
      symbol: z.string(),
      fee_config: z.object({
        api_fee: z.object({ taker_fee: paradexFee, maker_fee: paradexFee }),
      }),
    }),
  ),
});

function isNotFound(err: unknown): boolean {
  return err instanceof VenueHttpError && err.status === HTTP_NOT_FOUND;
}

export async function paradexRate(market: Market): Promise<MarketRate> {
  const symbol = `${isoTicker(market)}-USD-PERP`;
  const url = `${PARADEX_MARKETS_URL}?market=${symbol}`;
  const body = await getJson(url, paradexMarkets).catch((err: unknown) => {
    if (isNotFound(err)) return null;
    throw err;
  });
  const listed = body?.results.find((m) => m.symbol === symbol);
  if (!listed) return UNLISTED;
  const fees = listed.fee_config.api_fee;
  return {
    status: "listed",
    symbol,
    takerBps: fees.taker_fee.fee * BPS,
    makerBps: fees.maker_fee.fee * BPS,
    live: true,
    source: "Paradex API fee",
  };
}

const edgexMeta = z.object({
  data: z.object({
    contractList: z.array(
      z.object({
        contractName: z.string(),
        defaultTakerFeeRate: decimal,
        defaultMakerFeeRate: decimal,
        enableTrade: z.boolean(),
      }),
    ),
  }),
});

export async function edgexRate(market: Market): Promise<MarketRate> {
  const meta = await getJson(EDGEX_META_URL, edgexMeta);
  const name = `${isoTicker(market)}USDC`;
  const contract = meta.data.contractList.find(
    (c) => c.contractName === name && c.enableTrade,
  );
  if (!contract) return UNLISTED;
  return {
    status: "listed",
    symbol: name,
    takerBps: contract.defaultTakerFeeRate * BPS,
    makerBps: contract.defaultMakerFeeRate * BPS,
    live: true,
    source: "EdgeX contract list",
  };
}

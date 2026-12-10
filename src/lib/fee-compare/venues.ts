import { z } from "zod";
import { decimal, getJson, VenueHttpError } from "./http";
import {
  BPS,
  isoTicker,
  type Market,
  type MarketRate,
  UNLISTED,
} from "./markets";
import type { BookLevel, OrderBook } from "./orderbook";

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
const DYDX_BOOK_URL = "https://indexer.dydx.trade/v4/orderbooks/perpetualMarket";
const PARADEX_BOOK_URL = "https://api.prod.paradex.trade/v1/orderbook";
const PARADEX_BOOK_DEPTH = 100;
const EDGEX_DEPTH_URL =
  "https://edgex-prod-v2.edgex.exchange/api/v2/public/quote/getDepth";
const EDGEX_DEPTH_LEVEL = 200;
const EDGEX_META_TTL_MS = 60 * 60 * 1000;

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

export function isGainsPair(market: Market) {
  const ticker = isoTicker(market);
  return (pair: { from: string; to: string }) =>
    pair.from === ticker && pair.to === "USD";
}

export async function gainsRate(market: Market): Promise<MarketRate> {
  const vars = await getJson(GAINS_VARS_URL, gainsVars);
  const pair = vars.pairs.find(isGainsPair(market));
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
        interactive_fee: z.object({
          taker_fee: paradexFee,
          maker_fee: paradexFee,
        }),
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
  const fees = listed.fee_config.interactive_fee;
  return {
    status: "listed",
    symbol,
    takerBps: fees.taker_fee.fee * BPS,
    makerBps: fees.maker_fee.fee * BPS,
    live: true,
    source: "Paradex web app fee",
  };
}

const edgexMeta = z.object({
  data: z.object({
    contractList: z.array(
      z.object({
        contractId: z.string(),
        contractName: z.string(),
        defaultTakerFeeRate: decimal,
        defaultMakerFeeRate: decimal,
        enableTrade: z.boolean(),
      }),
    ),
  }),
});

type EdgexContract = z.infer<typeof edgexMeta>["data"]["contractList"][number];

let edgexMetaCache: {
  at: number;
  contracts: ReadonlyArray<EdgexContract>;
} | null = null;

async function edgexContracts(): Promise<ReadonlyArray<EdgexContract>> {
  const now = Date.now();
  if (edgexMetaCache && now - edgexMetaCache.at < EDGEX_META_TTL_MS) {
    return edgexMetaCache.contracts;
  }
  const meta = await getJson(EDGEX_META_URL, edgexMeta);
  edgexMetaCache = { at: now, contracts: meta.data.contractList };
  return meta.data.contractList;
}

export async function edgexRate(market: Market): Promise<MarketRate> {
  const contracts = await edgexContracts();
  const name = `${isoTicker(market)}USDC`;
  const contract = contracts.find(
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

const priceSize = z.object({ price: decimal, size: decimal });
const priceSizeBook = z.object({
  bids: z.array(priceSize),
  asks: z.array(priceSize),
});

export function dydxBook(symbol: string): Promise<OrderBook> {
  const url = `${DYDX_BOOK_URL}/${encodeURIComponent(symbol)}`;
  return getJson(url, priceSizeBook);
}

const paradexLevel = z
  .tuple([decimal, decimal])
  .transform(([price, size]): BookLevel => ({ price, size }));
const paradexBookSchema = z.object({
  bids: z.array(paradexLevel),
  asks: z.array(paradexLevel),
});

export function paradexBook(symbol: string): Promise<OrderBook> {
  const url =
    `${PARADEX_BOOK_URL}/${encodeURIComponent(symbol)}/interactive` +
    `?depth=${PARADEX_BOOK_DEPTH}`;
  return getJson(url, paradexBookSchema);
}

const edgexDepth = z.object({ data: z.array(priceSizeBook).min(1) });

export async function edgexBook(symbol: string): Promise<OrderBook> {
  const contracts = await edgexContracts();
  const contract = contracts.find((c) => c.contractName === symbol);
  if (!contract) throw new Error(`EdgeX contract ${symbol} missing`);
  const params = new URLSearchParams({
    contractId: contract.contractId,
    level: String(EDGEX_DEPTH_LEVEL),
  });
  const { data } = await getJson(`${EDGEX_DEPTH_URL}?${params}`, edgexDepth);
  const [book] = data;
  if (!book) throw new Error(`EdgeX depth for ${symbol} missing`);
  return book;
}

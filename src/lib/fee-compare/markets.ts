export const MARKETS = [
  "BTC",
  "ETH",
  "SOL",
  "XRP",
  "GOLD",
  "NVDA",
  "AAPL",
  "TSLA",
  "MSTR",
  "MU",
  "SNDK",
  "AMD",
  "COIN",
  "HOOD",
  "PLTR",
  "CRCL",
] as const;

export type Market = (typeof MARKETS)[number];

export const DEFAULT_MARKET: Market = "BTC";

export const BPS = 10_000;

const ISO_4217_CODES: Readonly<Partial<Record<Market, string>>> = {
  GOLD: "XAU",
};

export function isoTicker(market: Market): string {
  return ISO_4217_CODES[market] ?? market;
}

export function parseMarket(raw: string | null): Market | null {
  const ticker = (raw ?? DEFAULT_MARKET).trim().toUpperCase();
  return MARKETS.find((m) => m === ticker) ?? null;
}

export type MarketRate =
  | {
      status: "listed";
      symbol: string;
      takerBps: number;
      makerBps: number;
      live: boolean;
      source: string;
    }
  | { status: "unlisted" }
  | {
      status: "unavailable";
      reason: "venue_unreachable" | "builder_fee_unavailable" | "unsupported";
    };

export type ListedRate = Extract<MarketRate, { status: "listed" }>;

export const UNLISTED: MarketRate = { status: "unlisted" };

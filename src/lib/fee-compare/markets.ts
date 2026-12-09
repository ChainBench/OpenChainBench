export const MARKETS = ["BTC", "ETH", "SOL", "NVDA", "AAPL", "TSLA"] as const;

export type Market = (typeof MARKETS)[number];

export const DEFAULT_MARKET: Market = "BTC";

export const BPS = 10_000;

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
  | { status: "unavailable"; reason: "venue_unreachable" | "unsupported" };

export const UNLISTED: MarketRate = { status: "unlisted" };

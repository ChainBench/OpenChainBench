import { BPS } from "./markets";

export const TRADE_SIDES = ["buy", "sell"] as const;

export type TradeSide = (typeof TRADE_SIDES)[number];

export type BookLevel = { price: number; size: number };

export type OrderBook = {
  bids: ReadonlyArray<BookLevel>;
  asks: ReadonlyArray<BookLevel>;
};

export type Execution =
  | { status: "filled"; slippageBps: number; slippageUsd: number }
  | {
      status: "too_thin";
      fillableUsd: number;
      slippageBps: number;
      slippageUsd: number;
    }
  | {
      status: "unavailable";
      reason:
        | "venue_unreachable"
        | "empty_book"
        | "crossed_book"
        | "not_measured";
    };

const FILL_TOLERANCE = 1e-9;

export function parseTradeSide(raw: string | null): TradeSide | null {
  const side = raw ?? "buy";
  return TRADE_SIDES.find((s) => s === side) ?? null;
}

function usable(levels: ReadonlyArray<BookLevel>): BookLevel[] {
  return levels.filter(
    (l) => Number.isFinite(l.price) && Number.isFinite(l.size) &&
      l.price > 0 && l.size > 0,
  );
}

type Unavailable = Extract<Execution, { status: "unavailable" }>;

type Touch = { bids: BookLevel[]; asks: BookLevel[]; mid: number };

function touch(book: OrderBook): Touch | Unavailable {
  const bids = usable(book.bids).sort((a, b) => b.price - a.price);
  const asks = usable(book.asks).sort((a, b) => a.price - b.price);
  const bestBid = bids[0];
  const bestAsk = asks[0];
  if (!bestBid || !bestAsk) {
    return { status: "unavailable", reason: "empty_book" };
  }
  if (bestBid.price > bestAsk.price) {
    return { status: "unavailable", reason: "crossed_book" };
  }
  return { bids, asks, mid: (bestBid.price + bestAsk.price) / 2 };
}

export function walkBook(
  book: OrderBook,
  side: TradeSide,
  sizeUsd: number,
  midFrom?: OrderBook,
): Execution {
  const walked = touch(book);
  if ("status" in walked) return walked;
  const priced = midFrom === undefined ? walked : touch(midFrom);
  if ("status" in priced) return priced;
  const { bids, asks } = walked;
  const { mid } = priced;
  let filledUsd = 0;
  let baseQty = 0;
  let lastPrice = mid;
  for (const level of side === "buy" ? asks : bids) {
    const take = Math.min(level.price * level.size, sizeUsd - filledUsd);
    filledUsd += take;
    baseQty += take / level.price;
    lastPrice = level.price;
    if (filledUsd >= sizeUsd * (1 - FILL_TOLERANCE)) break;
  }
  if (filledUsd < sizeUsd * (1 - FILL_TOLERANCE)) {
    const atLastPrice = (sizeUsd - filledUsd) / lastPrice;
    return {
      status: "too_thin",
      fillableUsd: filledUsd,
      ...slippage(side, sizeUsd, (baseQty + atLastPrice) * mid),
    };
  }
  return { status: "filled", ...slippage(side, filledUsd, baseQty * mid) };
}

function slippage(side: TradeSide, paidUsd: number, atMid: number) {
  const slippageUsd = Math.max(
    0,
    side === "buy" ? paidUsd - atMid : atMid - paidUsd,
  );
  return { slippageBps: (slippageUsd / atMid) * BPS, slippageUsd };
}

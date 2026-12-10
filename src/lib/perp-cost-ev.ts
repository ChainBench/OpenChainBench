import params from "@/data/perp-high-leverage-params.json";
import { borrowPerHourAt, type CostModel, type CostRow, type Market } from "@/lib/perp-cost-model";

const HOURS_PER_YEAR = 24 * 365;

export const REALIZED_VOLATILITY = {
  measuredAt: params.readOn,
  window: "30 days of hourly Hyperliquid closes",
  annual: params.realizedVolatility,
} as const satisfies {
  measuredAt: string;
  window: string;
  annual: Record<Market, number>;
};

export function takeProfitProbability(move: number, room: number): number {
  return room / (room + move);
}

export function expectedHoldHours(
  move: number,
  room: number,
  annualVolatility: number,
): number {
  return ((move * room) / annualVolatility ** 2) * HOURS_PER_YEAR;
}

export function expectedHoldToTakeProfitHours(
  move: number,
  room: number,
  annualVolatility: number,
): number {
  return ((move * move + 2 * move * room) / (3 * annualVolatility ** 2)) * HOURS_PER_YEAR;
}

type EvParts = {
  fees: number;
  liquidation: number;
  borrowing: number | null;
};

export type EvRow = {
  row: CostRow;
  pTakeProfit: number;
  holdHours: number;
  ev: number;
  evShareOfMargin: number;
  parts: EvParts;
  mintedOnLoss: { token: string; amount: number } | null;
};

export type EvModel = {
  cost: CostModel;
  volatility: number;
  rows: EvRow[];
};

function evRow(row: CostRow, cost: CostModel, volatility: number): EvRow | null {
  if (row.roomPct === null) return null;
  const { margin, notional, move, market } = cost;
  const room = row.roomPct / 100;
  const pTakeProfit = takeProfitProbability(move, room);
  const pLiquidated = 1 - pTakeProfit;
  const holdHours = expectedHoldHours(move, room, volatility);
  const payout = row.venue.onLiquidation;
  const forfeits = payout.kind === "forfeit";
  const rate = borrowPerHourAt(row.venue, market, notional);
  const borrowedHours = forfeits
    ? pTakeProfit * expectedHoldToTakeProfitHours(move, room, volatility)
    : holdHours;

  const parts: EvParts = {
    fees: -(pTakeProfit * row.cost + pLiquidated * row.feesIfLiquidated),
    liquidation: forfeits ? -pLiquidated * (margin - notional * room) : 0,
    borrowing: rate === null ? null : -rate * notional * borrowedHours,
  };
  const ev = parts.fees + parts.liquidation + (parts.borrowing ?? 0);
  const mints = payout.kind === "forfeit" ? payout.mints : undefined;

  return {
    row,
    pTakeProfit,
    holdHours,
    ev,
    evShareOfMargin: ev / margin,
    parts,
    mintedOnLoss: mints
      ? { token: mints.token, amount: pLiquidated * margin * mints.perUsd }
      : null,
  };
}

export function computeEvModel(cost: CostModel): EvModel {
  const volatility = REALIZED_VOLATILITY.annual[cost.market];
  const rows = cost.live
    .map((row) => evRow(row, cost, volatility))
    .filter((r): r is EvRow => r !== null)
    .sort((a, b) => b.ev - a.ev);
  return { cost, volatility, rows };
}

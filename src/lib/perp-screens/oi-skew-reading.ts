import { fmtUnit } from "@/lib/format";
import type { OiSkewRow } from "./oi-skew";

const PERCENT = 100;

export function fmtSideShare(fraction: number): string {
  return `${Math.round(fraction * PERCENT)}%`;
}

function aprText(aprPct: number): string {
  return fmtUnit(Math.abs(aprPct), "pct");
}

const EVEN = "50%";

function holders(row: OiSkewRow, venueName: string): string {
  const where = `of ${row.symbol} open interest on ${venueName}`;
  const longs = fmtSideShare(row.longShare);
  if (longs === EVEN) return `Longs and shorts hold an equal share ${where}`;
  if (row.skew > 0) return `Longs hold ${longs} ${where}`;
  return `Shorts hold ${fmtSideShare(1 - row.longShare)} ${where}`;
}

function holdingClause(row: OiSkewRow): string {
  if (!row.carry) {
    return "no holding rate is available for this market";
  }
  const long = aprText(row.carry.longAprPct);
  const short = aprText(row.carry.shortAprPct);
  const bothSides = `longs ${long} a year, shorts ${short}`;
  switch (row.carry.paid) {
    case "short":
      return `shorts are paid ${short} a year to hold and longs pay ${long}`;
    case "long":
      return `longs are paid ${long} a year to hold and shorts pay ${short}`;
    case "both":
      return `both sides are paid to hold: ${bothSides}`;
    case "neither":
      return `both sides pay to hold: ${bothSides}`;
  }
}

export function oiSkewReading(row: OiSkewRow, venueName: string): string {
  return `${holders(row, venueName)}; ${holdingClause(row)}.`;
}

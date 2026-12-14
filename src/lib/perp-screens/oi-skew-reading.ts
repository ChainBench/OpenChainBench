import { fmtUnit } from "@/lib/format";
import type { OiSkewRow } from "./oi-skew";

type Carry = NonNullable<OiSkewRow["carry"]>;

const PERCENT = 100;

export function fmtSideShare(fraction: number): string {
  return `${Math.round(fraction * PERCENT)}%`;
}

export function fmtSkew(longShare: number): string {
  const longPct = Math.round(longShare * PERCENT);
  const skewPct = longPct - (PERCENT - longPct);
  return `${skewPct > 0 ? "+" : ""}${skewPct}%`;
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

function sideTerms(side: string, aprPct: number): string {
  if (aprPct === 0) return `${side} hold for free`;
  const rate = `${aprText(aprPct)} a year to hold`;
  return aprPct < 0 ? `${side} are paid ${rate}` : `${side} pay ${rate}`;
}

function freeSideClause({ longAprPct, shortAprPct }: Carry): string {
  if (longAprPct === 0 && shortAprPct === 0) return "both sides hold for free";
  return longAprPct === 0
    ? `${sideTerms("shorts", shortAprPct)} and longs hold for free`
    : `${sideTerms("longs", longAprPct)} and shorts hold for free`;
}

function holdingClause(row: OiSkewRow): string {
  if (!row.carry) {
    return "no holding rate is available for this market";
  }
  if (row.carry.longAprPct === 0 || row.carry.shortAprPct === 0) {
    return freeSideClause(row.carry);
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

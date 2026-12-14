import { fmtUnit } from "@/lib/format";

export function fmtLiveValue(
  value: number | null | undefined,
  unit: string,
): string {
  if (value == null) return "—";
  if (unit === "ms") {
    if (value < 1000) return `${Math.round(value)} ms`;
    return `${(value / 1000).toFixed(2)} s`;
  }
  if (unit === "s" || unit === "sec") return fmtUnit(value, unit);
  if (unit === "pct") return `${value.toFixed(1)}%`;
  if (unit === "bps" || unit === "bp") return `${value.toFixed(1)} bp`;
  if (unit === "usd") {
    if (value > 1e9) return `$${(value / 1e9).toFixed(1)}B`;
    if (value > 1e6) return `$${(value / 1e6).toFixed(1)}M`;
    if (value > 1e3) return `$${(value / 1e3).toFixed(1)}k`;
    return `$${value.toFixed(0)}`;
  }
  if (unit === "count") return value.toLocaleString();
  return String(value);
}

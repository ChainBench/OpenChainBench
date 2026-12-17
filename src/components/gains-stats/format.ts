export type GainsUnit = "usd" | "count" | "gns";

const THOUSAND = 1e3;
const MILLION = 1e6;
const BILLION = 1e9;

function compact(abs: number): string {
	if (abs >= BILLION) return `${(abs / BILLION).toFixed(2)}B`;
	if (abs >= MILLION)
		return `${(abs / MILLION).toFixed(abs >= 1e8 ? 0 : abs >= 1e7 ? 1 : 2)}M`;
	if (abs >= THOUSAND)
		return `${(abs / THOUSAND).toFixed(abs < 1e4 && abs % THOUSAND ? 1 : 0)}K`;
	return `${Math.round(abs)}`;
}

export function formatGains(v: number, unit: GainsUnit): string {
	const sign = v < 0 ? "−" : "";
	return `${sign}${unit === "usd" ? "$" : ""}${compact(Math.abs(v))}`;
}

export function formatCount(v: number): string {
	return Math.round(v).toLocaleString("en-US");
}

export function formatDay(day: string, withYear = false): string {
	return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		...(withYear ? { year: "numeric" } : {}),
		timeZone: "UTC",
	});
}

export function formatChange(
	current: number,
	previous: number | null,
): string | null {
	if (previous === null || previous <= 0) return null;
	const pct = (current / previous - 1) * 100;
	return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}

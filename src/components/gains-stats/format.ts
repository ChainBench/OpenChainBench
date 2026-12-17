export type GainsUnit = "usd" | "count" | "gns";

const THOUSAND = 1e3;
const MILLION = 1e6;
const BILLION = 1e9;
const MAX_TICK_DECIMALS = 4;

const TIERS: readonly { scale: number; suffix: string }[] = [
	{ scale: BILLION, suffix: "B" },
	{ scale: MILLION, suffix: "M" },
	{ scale: THOUSAND, suffix: "K" },
	{ scale: 1, suffix: "" },
];

const MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
];

function tierIndex(abs: number): number {
	const k = TIERS.findIndex((t) => abs >= t.scale);
	return k === -1 ? TIERS.length - 1 : k;
}

function decimals(v: number, scale: number): number {
	if (scale === 1) return 0;
	if (scale === THOUSAND) return v < 10 && !Number.isInteger(v) ? 1 : 0;
	if (scale === BILLION) return 2;
	return v >= 100 ? 0 : v >= 10 ? 1 : 2;
}

function inTier(abs: number, scale: number): string {
	const v = abs / scale;
	const rounded = Number(v.toFixed(decimals(v, scale)));
	return rounded.toFixed(decimals(rounded, scale));
}

function compact(abs: number): string {
	const k = tierIndex(abs);
	const text = inTier(abs, TIERS[k].scale);
	if (k > 0 && Number(text) >= THOUSAND) {
		const up = TIERS[k - 1];
		return `${inTier(abs, up.scale)}${up.suffix}`;
	}
	return `${text}${TIERS[k].suffix}`;
}

function prefix(v: number, unit: GainsUnit): string {
	return `${v < 0 ? "−" : ""}${unit === "usd" ? "$" : ""}`;
}

export function formatGains(v: number, unit: GainsUnit): string {
	return `${prefix(v, unit)}${compact(Math.abs(v))}`;
}

function exactDecimals(x: number): number {
	for (let d = 0; d < MAX_TICK_DECIMALS; d++) {
		if (Math.abs(Number(x.toFixed(d)) - x) < 1e-9) return d;
	}
	return MAX_TICK_DECIMALS;
}

export function tickFormatter(
	ticks: readonly number[],
	unit: GainsUnit,
): (v: number) => string {
	const tier = TIERS[tierIndex(Math.max(...ticks.map(Math.abs)))];
	const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 0;
	const digits = exactDecimals(step / tier.scale);
	return (v) =>
		v === 0
			? "0"
			: `${prefix(v, unit)}${(Math.abs(v) / tier.scale).toFixed(digits)}${tier.suffix}`;
}

export function formatDay(day: string, withYear = false): string {
	const [year, month, date] = day.split("-").map(Number);
	const text = `${date} ${MONTHS[month - 1]}`;
	return withYear ? `${text} ${year}` : text;
}

export function formatChange(
	current: number,
	previous: number | null,
): string | null {
	if (previous === null || previous <= 0) return null;
	const pct = (current / previous - 1) * 100;
	return `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}%`;
}

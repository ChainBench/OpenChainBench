import { shiftDay } from "@/lib/utc-day";
import type { GainsHistory } from "./history-schema";

type ChainDay = GainsHistory["chainDays"][number];
type GnsDay = GainsHistory["gnsDays"][number];
type ChainSlug = ChainDay["chain"];

export type Series = { key: string; label: string; values: number[] };

export type GainsRange = "30d" | "90d" | "1y" | "all";

export const GAINS_RANGES: readonly GainsRange[] = ["30d", "90d", "1y", "all"];

const RANGE_DAYS: Record<GainsRange, number | null> = {
	"30d": 30,
	"90d": 90,
	"1y": 365,
	all: null,
};

const TOP_COLLATERALS = 4;
const CENTS = 100;
const MILLI = 1000;

export type BreakdownRow = {
	key: string;
	label: string;
	chain: ChainSlug;
	volumeUsd: number;
	tradingFeesUsd: number;
	oiUsd: number;
};

export type WindowSummary = {
	days: number;
	volumeUsd: number;
	previousVolumeUsd: number | null;
	feesUsd: number;
	previousFeesUsd: number | null;
	newTraders: number;
	meanNewTraders: number;
	supplyChangeGns: number | null;
	buybackUsd: number;
	buybackGns: { burned: number; treasury: number; staking: number };
	byChain: (BreakdownRow & {
		holdingFeesUsd: number;
		tradersLastDay: number;
	})[];
	byCollateral: BreakdownRow[];
	supplyByChain: {
		chain: ChainSlug;
		label: string;
		supplyGns: number;
		changeGns: number;
	}[];
};

type GainsGns = {
	supply: number[];
	mints: Series[];
	burns: Series[];
	buybackUsd: number[];
};

export type GainsView = {
	generatedAt: string;
	completeThrough: string;
	days: string[];
	chains: { slug: ChainSlug; name: string }[];
	volumeByChain: Series[];
	volumeByCollateral: Series[];
	oiLong: number[];
	oiShort: number[];
	feeDestinations: Series[];
	newTraders: number[];
	returningTraders: number[];
	active7d: number[];
	active30d: number[];
	gns: GainsGns | null;
	windows: Record<GainsRange, WindowSummary>;
};

function daysBetween(first: string, last: string): string[] {
	const out: string[] = [];
	for (let d = first; d <= last; d = shiftDay(d, 1)) out.push(d);
	return out;
}

function usd(cents: number): number {
	return cents / CENTS;
}

function gns(milli: number): number {
	return milli / MILLI;
}

function sum(values: readonly number[]): number {
	return values.reduce((a, b) => a + b, 0);
}

function indexBy<T extends { day: string }>(
	rows: readonly T[],
	key: (r: T) => string,
) {
	const out = new Map<string, T>();
	for (const r of rows) out.set(`${key(r)}|${r.day}`, r);
	return out;
}

function chainSeries(
	h: GainsHistory,
	days: readonly string[],
	pick: (r: ChainDay) => number,
): Series[] {
	const byKey = indexBy(h.chainDays, (r) => r.chain);
	return h.chains.map((c) => ({
		key: c.slug,
		label: c.name,
		values: days.map((d) => {
			const row = byKey.get(`${c.slug}|${d}`);
			return row ? pick(row) : 0;
		}),
	}));
}

function totals(series: readonly Series[], length: number): number[] {
	const out = new Array<number>(length).fill(0);
	for (const s of series) {
		s.values.forEach((v, i) => {
			out[i] += v;
		});
	}
	return out;
}

function collateralSeries(h: GainsHistory, days: readonly string[]): Series[] {
	const bySymbol = new Map<string, number[]>();
	const index = new Map(days.map((d, i) => [d, i]));
	for (const r of h.collateralDays) {
		const i = index.get(r.day);
		if (i === undefined) continue;
		const values =
			bySymbol.get(r.collateral) ?? new Array<number>(days.length).fill(0);
		values[i] += usd(r.volumeCents);
		bySymbol.set(r.collateral, values);
	}
	const ranked = [...bySymbol.entries()].sort((a, b) => sum(b[1]) - sum(a[1]));
	const top = ranked.slice(0, TOP_COLLATERALS).map(([symbol, values]) => ({
		key: symbol,
		label: symbol,
		values,
	}));
	const rest = ranked.slice(TOP_COLLATERALS);
	if (rest.length === 0) return top;
	const other = days.map((_, i) => sum(rest.map(([, values]) => values[i])));
	return [...top, { key: "other", label: "Other", values: other }];
}

function feeDestinations(h: GainsHistory, days: readonly string[]): Series[] {
	const parts: [string, string, (r: ChainDay) => number][] = [
		["vault", "Vaults", (r) => r.vaultFeeCents],
		["staker", "GNS stakers", (r) => r.stakerFeeCents],
		["gov", "Governance", (r) => r.govFeeCents],
		["referral", "Referrals", (r) => r.referralFeeCents],
		["trigger", "Trigger bots", (r) => r.triggerFeeCents],
		["holding", "Holding fees", (r) => r.holdingFeeCents],
	];
	return parts.map(([key, label, pick]) => ({
		key,
		label,
		values: totals(
			chainSeries(h, days, (r) => usd(pick(r))),
			days.length,
		),
	}));
}

function gnsView(h: GainsHistory, days: readonly string[]): GainsGns | null {
	if (h.gnsDays.length === 0) return null;
	const index = new Map(days.map((d, i) => [d, i]));
	const zero = () => new Array<number>(days.length).fill(0);
	const supply = zero();
	const buybackUsd = zero();
	const mintParts: [string, string, (g: GnsDay) => number][] = [
		["vault", "Vault mint", (g) => g.vaultMintMilli],
		["rewards", "Rewards mint", (g) => g.rewardsMintMilli],
		["other", "Other mint", (g) => g.otherMintMilli],
	];
	const burnParts: [string, string, (g: GnsDay) => number][] = [
		["buyback", "Buyback burn", (g) => g.buybackBurnMilli],
		["vault", "Vault burn", (g) => g.vaultBurnMilli],
		["other", "Other burn", (g) => g.otherBurnMilli],
	];
	const mints = mintParts.map(([key, label]) => ({
		key,
		label,
		values: zero(),
	}));
	const burns = burnParts.map(([key, label]) => ({
		key,
		label,
		values: zero(),
	}));
	for (const g of h.gnsDays) {
		const i = index.get(g.day);
		if (i === undefined) continue;
		supply[i] += gns(g.supplyMilli);
		buybackUsd[i] += usd(g.buybackSpentCents);
		mintParts.forEach(([, , pick], k) => {
			mints[k].values[i] += gns(pick(g));
		});
		burnParts.forEach(([, , pick], k) => {
			burns[k].values[i] += gns(pick(g));
		});
	}
	return { supply, mints, burns, buybackUsd };
}

function latestOnOrBefore<T extends { day: string }>(
	rows: readonly T[],
	day: string,
): T | undefined {
	let best: T | undefined;
	for (const r of rows)
		if (r.day <= day && (!best || r.day > best.day)) best = r;
	return best;
}

function earliestOnOrAfter<T extends { day: string }>(
	rows: readonly T[],
	day: string,
): T | undefined {
	let best: T | undefined;
	for (const r of rows)
		if (r.day >= day && (!best || r.day < best.day)) best = r;
	return best;
}

function openingSupplyMilli(g: GnsDay): number {
	const minted =
		g.vaultMintMilli + g.rewardsMintMilli + g.bridgeInMilli + g.otherMintMilli;
	const burned =
		g.vaultBurnMilli +
		g.buybackBurnMilli +
		g.bridgeOutMilli +
		g.otherBurnMilli;
	return g.supplyMilli - minted + burned;
}

function everyChainHasSupply(h: GainsHistory): boolean {
	return h.chains.every((c) =>
		h.gnsDays.some((g) => g.chain === c.slug && g.day === h.completeThrough),
	);
}

function inWindow(day: string, first: string, last: string): boolean {
	return day >= first && day <= last;
}

function chainBreakdown(
	h: GainsHistory,
	first: string,
	last: string,
): WindowSummary["byChain"] {
	return h.chains.flatMap((c) => {
		const rows = h.chainDays.filter(
			(r) => r.chain === c.slug && inWindow(r.day, first, last),
		);
		if (rows.every((r) => r.actions === 0)) return [];
		const lastRow = rows.find((r) => r.day === last);
		return [
			{
				key: c.slug,
				label: c.name,
				chain: c.slug,
				volumeUsd: usd(sum(rows.map((r) => r.volumeCents))),
				tradingFeesUsd: usd(
					sum(rows.map((r) => r.tradingFeeCents + r.liquidationFeeCents)),
				),
				holdingFeesUsd: usd(sum(rows.map((r) => r.holdingFeeCents))),
				oiUsd: lastRow ? usd(lastRow.oiLongCents + lastRow.oiShortCents) : 0,
				tradersLastDay: lastRow?.traders ?? 0,
			},
		];
	});
}

function collateralBreakdown(
	h: GainsHistory,
	first: string,
	last: string,
): BreakdownRow[] {
	const names = new Map(h.chains.map((c) => [c.slug, c.name]));
	const rows = new Map<string, BreakdownRow>();
	for (const r of h.collateralDays) {
		if (!inWindow(r.day, first, last)) continue;
		const key = `${r.chain}:${r.collateral}`;
		const row = rows.get(key) ?? {
			key,
			label: `${r.collateral} · ${names.get(r.chain) ?? r.chain}`,
			chain: r.chain,
			volumeUsd: 0,
			tradingFeesUsd: 0,
			oiUsd: 0,
		};
		row.volumeUsd += usd(r.volumeCents);
		row.tradingFeesUsd += usd(r.feeCents);
		if (r.day === last) row.oiUsd = usd(r.oiCents);
		rows.set(key, row);
	}
	return [...rows.values()].sort((a, b) => b.volumeUsd - a.volumeUsd);
}

function supplyBreakdown(
	h: GainsHistory,
	first: string,
	last: string,
): WindowSummary["supplyByChain"] {
	return h.chains.flatMap((c) => {
		const rows = h.gnsDays.filter((g) => g.chain === c.slug);
		const end = latestOnOrBefore(rows, last);
		if (!end) return [];
		const prior = latestOnOrBefore(rows, shiftDay(first, -1));
		const startSupply = gns(
			prior?.supplyMilli ??
				openingSupplyMilli(earliestOnOrAfter(rows, first) ?? end),
		);
		return [
			{
				chain: c.slug,
				label: c.name,
				supplyGns: gns(end.supplyMilli),
				changeGns: gns(end.supplyMilli) - startSupply,
			},
		];
	});
}

function windowSummary(
	h: GainsHistory,
	view: Omit<GainsView, "windows">,
	fees: number[],
	range: GainsRange,
): WindowSummary {
	const total = view.days.length;
	const span = Math.min(RANGE_DAYS[range] ?? total, total);
	const from = total - span;
	const first = view.days[from];
	const last = view.days[total - 1];
	const volume = totals(view.volumeByChain, total);
	const windowSum = (values: number[]) => sum(values.slice(from));
	const previous = (values: number[]) =>
		from - span >= 0 ? sum(values.slice(from - span, from)) : null;
	const totalDays = h.totalDays.filter((t) => inWindow(t.day, first, last));
	const gnsRows = h.gnsDays.filter((g) => inWindow(g.day, first, last));
	const supplyByChain = supplyBreakdown(h, first, last);
	return {
		days: span,
		volumeUsd: windowSum(volume),
		previousVolumeUsd: previous(volume),
		feesUsd: windowSum(fees),
		previousFeesUsd: previous(fees),
		newTraders: sum(totalDays.map((t) => t.newTraders)),
		meanNewTraders: totalDays.length
			? sum(totalDays.map((t) => t.newTraders)) / totalDays.length
			: 0,
		supplyChangeGns: supplyByChain.length
			? sum(supplyByChain.map((s) => s.changeGns))
			: null,
		buybackUsd: usd(sum(gnsRows.map((g) => g.buybackSpentCents))),
		buybackGns: {
			burned: gns(sum(gnsRows.map((g) => g.buybackBurnMilli))),
			treasury: gns(sum(gnsRows.map((g) => g.buybackToTreasuryMilli))),
			staking: gns(sum(gnsRows.map((g) => g.buybackToStakingMilli))),
		},
		byChain: chainBreakdown(h, first, last),
		byCollateral: collateralBreakdown(h, first, last),
		supplyByChain,
	};
}

export function toGainsView(history: GainsHistory): GainsView | null {
	const firstWholeDay = shiftDay(history.firstDay, 1);
	if (history.completeThrough < firstWholeDay) return null;
	const h = everyChainHasSupply(history)
		? history
		: { ...history, gnsDays: [] };
	const days = daysBetween(firstWholeDay, h.completeThrough);
	const volumeByChain = chainSeries(h, days, (r) => usd(r.volumeCents));
	const totalByDay = new Map(h.totalDays.map((t) => [t.day, t]));
	const dayTotals = days.map((d) => totalByDay.get(d));
	const base = {
		generatedAt: h.generatedAt,
		completeThrough: h.completeThrough,
		days,
		chains: h.chains.map((c) => ({ slug: c.slug, name: c.name })),
		volumeByChain,
		volumeByCollateral: collateralSeries(h, days),
		oiLong: totals(
			chainSeries(h, days, (r) => usd(r.oiLongCents)),
			days.length,
		),
		oiShort: totals(
			chainSeries(h, days, (r) => usd(r.oiShortCents)),
			days.length,
		),
		feeDestinations: feeDestinations(h, days),
		newTraders: dayTotals.map((t) => t?.newTraders ?? 0),
		returningTraders: dayTotals.map((t) => (t ? t.traders - t.newTraders : 0)),
		active7d: dayTotals.map((t) => t?.traders7d ?? 0),
		active30d: dayTotals.map((t) => t?.traders30d ?? 0),
		gns: gnsView(h, days),
	};
	const fees = totals(
		chainSeries(h, days, (r) =>
			usd(r.tradingFeeCents + r.liquidationFeeCents + r.holdingFeeCents),
		),
		days.length,
	);
	const windows = Object.fromEntries(
		GAINS_RANGES.map((r) => [r, windowSummary(h, base, fees, r)]),
	) as Record<GainsRange, WindowSummary>;
	return { ...base, windows };
}

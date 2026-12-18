"use client";

import { useState } from "react";
import { niceTicks } from "@/components/time-series-chart/scales";
import { fmtCountFull } from "@/lib/live/format";
import {
	type GainsUnit,
	formatDay,
	formatGains,
	tickFormatter,
} from "./format";

export type ChartSeries = { label: string; color: string; values: number[] };

type Props = {
	label: string;
	days: string[];
	series: ChartSeries[];
	kind: "stack" | "lines";
	unit: GainsUnit;
	zeroBaseline?: boolean;
};

const W = 640;
const H = 240;
const PAD = { l: 72, r: 8, t: 10, b: 28 };
const PLOT_W = W - PAD.l - PAD.r;
const PLOT_H = H - PAD.t - PAD.b;
const X_TICKS = 5;
const Y_STEPS = 4;

function extent(
	series: ChartSeries[],
	kind: Props["kind"],
	n: number,
	zero: boolean,
) {
	let lo = zero ? 0 : Number.POSITIVE_INFINITY;
	let hi = zero ? 0 : Number.NEGATIVE_INFINITY;
	for (let i = 0; i < n; i++) {
		if (kind === "lines") {
			for (const s of series) {
				hi = Math.max(hi, s.values[i]);
				lo = Math.min(lo, s.values[i]);
			}
			continue;
		}
		let up = 0;
		let down = 0;
		for (const s of series) {
			if (s.values[i] >= 0) up += s.values[i];
			else down += s.values[i];
		}
		hi = Math.max(hi, up);
		lo = Math.min(lo, down);
	}
	return niceTicks(lo, hi === lo ? lo + 1 : hi, Y_STEPS);
}

function formatValue(v: number, unit: GainsUnit): string {
	return unit === "usd" ? formatGains(v, unit) : fmtCountFull(v);
}

function Bars({
	series,
	days,
	y,
}: {
	series: ChartSeries[];
	days: string[];
	y: (v: number) => number;
}) {
	const n = days.length;
	const bw = PLOT_W / n;
	const rects: React.ReactNode[] = [];
	for (let i = 0; i < n; i++) {
		let up = 0;
		let down = 0;
		series.forEach((s) => {
			const v = s.values[i];
			if (!v) return;
			const from = v >= 0 ? up : down;
			const to = from + v;
			if (v >= 0) up = to;
			else down = to;
			rects.push(
				<rect
					key={`${days[i]}-${s.label}`}
					x={PAD.l + bw * i + bw * 0.08}
					width={Math.max(bw * 0.84, 0.6)}
					y={y(Math.max(from, to))}
					height={Math.abs(y(from) - y(to))}
					fill={s.color}
				/>,
			);
		});
	}
	return <>{rects}</>;
}

function Lines({
	series,
	n,
	y,
}: {
	series: ChartSeries[];
	n: number;
	y: (v: number) => number;
}) {
	const bw = PLOT_W / n;
	return (
		<>
			{series.map((s) => (
				<polyline
					key={s.label}
					points={s.values
						.map((v, i) => `${PAD.l + bw * (i + 0.5)},${y(v)}`)
						.join(" ")}
					fill="none"
					stroke={s.color}
					strokeWidth={1.6}
				/>
			))}
		</>
	);
}

function stackTotal(series: ChartSeries[], i: number): number {
	return series.reduce((sum, s) => sum + s.values[i], 0);
}

function describe(
	days: string[],
	series: ChartSeries[],
	kind: Props["kind"],
	i: number,
	unit: GainsUnit,
): string {
	const values = series.map(
		(s) => `${s.label} ${formatValue(Math.abs(s.values[i]), unit)}`,
	);
	if (kind === "stack")
		values.push(`Total ${formatValue(stackTotal(series, i), unit)}`);
	return `${formatDay(days[i], true)}: ${values.join(", ")}`;
}

const LABEL = "fill-ink-faint text-[10px] max-sm:text-[18px]";

function Axes({
	days,
	unit,
	scale,
}: {
	days: string[];
	unit: GainsUnit;
	scale: { lo: number; ticks: number[]; y: (v: number) => number };
}) {
	const n = days.length;
	const bw = PLOT_W / n;
	const { lo, ticks, y } = scale;
	const formatTick = tickFormatter(ticks, unit);
	const xTicks = Array.from({ length: X_TICKS }, (_, k) =>
		Math.round(((n - 1) * k) / (X_TICKS - 1)),
	);
	return (
		<>
			{ticks.map((v) => (
				<g key={v}>
					<line
						x1={PAD.l}
						x2={W - PAD.r}
						y1={y(v)}
						y2={y(v)}
						className="stroke-rule-strong"
						strokeWidth={0.6}
					/>
					<text x={PAD.l - 6} y={y(v) + 3} textAnchor="end" className={LABEL}>
						{formatTick(v)}
					</text>
				</g>
			))}
			{lo < 0 && (
				<line
					x1={PAD.l}
					x2={W - PAD.r}
					y1={y(0)}
					y2={y(0)}
					className="stroke-ink-faint"
				/>
			)}
			{xTicks.map((i, k) => (
				<text
					key={i}
					x={PAD.l + bw * (i + 0.5)}
					y={H - 6}
					textAnchor={k === 0 ? "start" : k === X_TICKS - 1 ? "end" : "middle"}
					className={LABEL}
				>
					{formatDay(days[i])}
				</text>
			))}
		</>
	);
}

const TOTAL_ROW =
	"mt-1 border-t border-rule pt-1 pl-4 font-medium tabular-nums text-ink";

function Tooltip({
	days,
	series,
	unit,
	focus,
	showTotal,
}: {
	days: string[];
	series: ChartSeries[];
	unit: GainsUnit;
	focus: number;
	showTotal: boolean;
}) {
	return (
		<div
			aria-hidden
			className="pointer-events-none absolute top-2 rounded-md border border-rule-strong bg-surface px-3 py-2 text-[12px] shadow-sm"
			style={focus > days.length / 2 ? { left: "4rem" } : { right: "0.5rem" }}
		>
			<p className="font-medium text-ink">{formatDay(days[focus], true)}</p>
			{series.map((s) => (
				<p
					key={s.label}
					className="flex items-center gap-2 tabular-nums text-ink-soft"
				>
					<span
						className="inline-block size-2 rounded-sm"
						style={{ background: s.color }}
						aria-hidden
					/>
					{s.label}: {formatValue(Math.abs(s.values[focus]), unit)}
				</p>
			))}
			{showTotal && (
				<p className={TOTAL_ROW}>
					Total: {formatValue(stackTotal(series, focus), unit)}
				</p>
			)}
		</div>
	);
}

export function GainsChart({
	label,
	days,
	series,
	kind,
	unit,
	zeroBaseline = true,
}: Props) {
	const n = days.length;
	const [focus, setFocus] = useState<number | null>(null);
	if (n === 0) return null;
	const { lo, hi, yTicks } = extent(series, kind, n, zeroBaseline);
	const y = (v: number) => PAD.t + (PLOT_H * (hi - v)) / (hi - lo);
	const bw = PLOT_W / n;
	const indexAt = (clientX: number, rect: DOMRect) =>
		Math.min(
			n - 1,
			Math.max(
				0,
				Math.floor((((clientX - rect.left) / rect.width) * W - PAD.l) / bw),
			),
		);

	return (
		<div
			className="relative mt-2 focus-visible:outline-2 focus-visible:outline-accent"
			role="slider"
			aria-label={label}
			aria-valuemin={0}
			aria-valuemax={n - 1}
			aria-valuenow={focus ?? n - 1}
			aria-valuetext={describe(days, series, kind, focus ?? n - 1, unit)}
			tabIndex={0}
			onPointerMove={(e) =>
				setFocus(indexAt(e.clientX, e.currentTarget.getBoundingClientRect()))
			}
			onPointerLeave={() => setFocus(null)}
			onBlur={() => setFocus(null)}
			onKeyDown={(e) => {
				if (e.key === "ArrowLeft") setFocus((f) => Math.max(0, (f ?? n) - 1));
				if (e.key === "ArrowRight")
					setFocus((f) => Math.min(n - 1, (f ?? -1) + 1));
			}}
		>
			<svg
				viewBox={`0 0 ${W} ${H}`}
				className="block h-auto w-full"
				aria-hidden
			>
				<Axes days={days} unit={unit} scale={{ lo, ticks: yTicks, y }} />
				{kind === "stack" ? (
					<Bars series={series} days={days} y={y} />
				) : (
					<Lines series={series} n={n} y={y} />
				)}
				{focus !== null && (
					<line
						x1={PAD.l + bw * (focus + 0.5)}
						x2={PAD.l + bw * (focus + 0.5)}
						y1={PAD.t}
						y2={PAD.t + PLOT_H}
						className="stroke-ink-muted"
						strokeDasharray="2 2"
					/>
				)}
			</svg>
			{focus !== null && (
				<Tooltip
					days={days}
					series={series}
					unit={unit}
					focus={focus}
					showTotal={kind === "stack"}
				/>
			)}
		</div>
	);
}

export function ChartLegend({
	series,
}: {
	series: Pick<ChartSeries, "label" | "color">[];
}) {
	return (
		<ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-ink-soft">
			{series.map((s) => (
				<li key={s.label} className="flex items-center gap-1.5">
					<span
						className="inline-block size-2.5 rounded-sm"
						style={{ background: s.color }}
						aria-hidden
					/>
					{s.label}
				</li>
			))}
		</ul>
	);
}

import type {
	GainsView,
	Series,
	WindowSummary,
} from "@/lib/gains-stats/series";
import { formatChange, type GainsUnit } from "./format";
import { ChartLegend, type ChartSeries, GainsChart } from "./gains-chart";
import { INK_COLOR } from "./palette";

export type Split = "chain" | "collateral";

export type BoardWindow = {
	view: GainsView;
	summary: WindowSummary;
	days: string[];
	from: number;
	last: number;
	label: string;
	period: string;
	split: Split;
};

export function capitalized(text: string): string {
	return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

export function colored(
	series: Series[],
	colors: Record<string, string> | string[],
	from: number,
	sign = 1,
): ChartSeries[] {
	return series
		.map((s, i) => ({
			label: s.label,
			color: Array.isArray(colors)
				? colors[i % colors.length]
				: (colors[s.key] ?? INK_COLOR),
			values: s.values.slice(from).map((v) => v * sign),
		}))
		.filter((s) => s.values.some((v) => v !== 0));
}

export function Kpi({
	label,
	value,
	children,
}: {
	label: string;
	value: string;
	children?: React.ReactNode;
}) {
	return (
		<div className="border-rule-strong p-4 [&:not(:first-child)]:border-l max-lg:[&:nth-child(4)]:border-l-0 max-lg:[&:nth-child(n+4)]:border-t max-sm:border-l-0 max-sm:[&:nth-child(even)]:border-l max-sm:[&:nth-child(n+3)]:border-t">
			<p className="label-mono text-ink-faint">{label}</p>
			<p className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-ink sm:text-[28px]">
				{value}
			</p>
			<div className="mt-1.5 text-[12px] tabular-nums text-ink-muted">
				{children}
			</div>
		</div>
	);
}

export function Change({
	current,
	previous,
	label,
}: {
	current: number;
	previous: number | null;
	label: string;
}) {
	const change = formatChange(current, previous);
	if (!change) return null;
	return (
		<>
			<span
				className={
					current >= (previous ?? 0)
						? "text-emerald-700 dark:text-emerald-400"
						: "text-red-700 dark:text-red-400"
				}
			>
				{change}
			</span>{" "}
			vs previous {label}
		</>
	);
}

export function Panel({
	title,
	note,
	children,
}: {
	title: string;
	note: string;
	children: React.ReactNode;
}) {
	return (
		<div className="rounded-xl border border-rule p-4">
			<h3 className="text-sm font-semibold text-ink">{title}</h3>
			<p className="mt-1 text-[12px] text-ink-muted">{note}</p>
			{children}
		</div>
	);
}

export function ChartPanel({
	title,
	note,
	days,
	series,
	kind,
	unit,
	zeroBaseline,
	legend = true,
	children,
}: {
	title: string;
	note: string;
	days: string[];
	series: ChartSeries[];
	kind: "stack" | "lines";
	unit: GainsUnit;
	zeroBaseline?: boolean;
	legend?: boolean;
	children?: React.ReactNode;
}) {
	return (
		<Panel title={title} note={note}>
			<GainsChart
				label={title}
				days={days}
				series={series}
				kind={kind}
				unit={unit}
				zeroBaseline={zeroBaseline}
			/>
			{legend && <ChartLegend series={series} />}
			{children}
		</Panel>
	);
}

export function Section({
	title,
	intro,
	children,
}: {
	title: string;
	intro: string;
	children: React.ReactNode;
}) {
	return (
		<section className="mt-12">
			<h2 className="text-[22px] font-bold tracking-tight text-ink">{title}</h2>
			<p className="mt-1.5 max-w-3xl text-sm text-ink-muted">{intro}</p>
			<div className="mt-4 grid gap-6 lg:grid-cols-2">{children}</div>
		</section>
	);
}

"use client";

import { useMemo, useState } from "react";
import {
	GAINS_RANGES,
	type GainsRange,
	type GainsView,
} from "@/lib/gains-stats/series";
import { formatDay } from "./format";
import {
	BreakdownSection,
	FeesSection,
	GnsSection,
	KpiStrip,
	TradersSection,
	TradingSection,
} from "./gains-sections";
import type { BoardWindow, Split } from "./gains-ui";

const RANGE_LABEL: Record<GainsRange, string> = {
	"30d": "30D",
	"90d": "90D",
	"1y": "1Y",
	all: "All",
};

const SPLITS: readonly Split[] = ["chain", "collateral"];

const SPLIT_LABEL: Record<Split, string> = {
	chain: "Chain",
	collateral: "Collateral",
};

function Segmented<T extends string>({
	label,
	options,
	value,
	onChange,
	names,
}: {
	label: string;
	options: readonly T[];
	value: T;
	onChange: (v: T) => void;
	names: Record<T, string>;
}) {
	return (
		<div className="flex items-center gap-2">
			<span className="label-mono text-ink-faint">{label}</span>
			<div className="inline-flex overflow-hidden rounded-lg border border-rule-strong">
				{options.map((o) => (
					<button
						key={o}
						type="button"
						aria-pressed={o === value}
						onClick={() => onChange(o)}
						className="min-h-9 px-3 text-[12px] font-medium text-ink-soft aria-pressed:bg-ink aria-pressed:text-paper focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
					>
						{names[o]}
					</button>
				))}
			</div>
		</div>
	);
}

export function GainsStatsBoard({ view }: { view: GainsView }) {
	const [range, setRange] = useState<GainsRange>("90d");
	const [split, setSplit] = useState<Split>("chain");
	const w = useMemo<BoardWindow>(() => {
		const summary = view.windows[range];
		const from = view.days.length - summary.days;
		return {
			view,
			summary,
			days: view.days.slice(from),
			from,
			last: view.days.length - 1,
			label:
				range === "all"
					? `since ${formatDay(view.days[0], true)}`
					: `${summary.days} days`,
			split,
		};
	}, [view, range, split]);

	return (
		<>
			<div className="sticky top-[var(--site-topbar-h)] z-10 mt-8 flex flex-wrap items-center gap-4 border-b border-rule-strong bg-paper py-3">
				<Segmented
					label="Range"
					options={GAINS_RANGES}
					value={range}
					onChange={setRange}
					names={RANGE_LABEL}
				/>
				<Segmented
					label="Split by"
					options={SPLITS}
					value={split}
					onChange={setSplit}
					names={SPLIT_LABEL}
				/>
				<p className="ml-auto text-[12px] text-ink-muted">
					Closed UTC days through {formatDay(view.days[w.last], true)}
				</p>
			</div>
			<KpiStrip w={w} />
			<TradingSection w={w} />
			<FeesSection w={w} />
			<TradersSection w={w} />
			<GnsSection w={w} />
			<BreakdownSection w={w} />
		</>
	);
}

"use client";

import { useMemo, useState } from "react";
import {
	GAINS_RANGES,
	type GainsRange,
	type GainsView,
} from "@/lib/gains-stats/series";
import { Segmented } from "@/components/perp-cost-controls";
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

const RANGE_OPTIONS = GAINS_RANGES.map((r) => ({
	value: r,
	label: RANGE_LABEL[r],
}));

const SPLIT_OPTIONS: readonly { value: Split; label: string }[] = [
	{ value: "chain", label: "Chain" },
	{ value: "collateral", label: "Collateral" },
];

export function GainsStatsBoard({ view }: { view: GainsView }) {
	const [range, setRange] = useState<GainsRange>("90d");
	const [split, setSplit] = useState<Split>("chain");
	const w = useMemo<BoardWindow>(() => {
		const summary = view.windows[range];
		const from = view.days.length - summary.days;
		const since = `since ${formatDay(view.days[0], true)}`;
		return {
			view,
			summary,
			days: view.days.slice(from),
			from,
			last: view.days.length - 1,
			label: range === "all" ? since : `${summary.days} days`,
			period: range === "all" ? since : `over ${summary.days} days`,
			split,
		};
	}, [view, range, split]);

	return (
		<>
			<div className="mt-8 flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-rule-strong bg-paper py-3 sm:sticky sm:top-[var(--site-topbar-h)] sm:z-10">
				<Segmented
					id="gains-range"
					label="Range"
					options={RANGE_OPTIONS}
					value={range}
					onChange={setRange}
				/>
				<Segmented
					id="gains-split"
					label="Split by"
					options={SPLIT_OPTIONS}
					value={split}
					onChange={setSplit}
				/>
				<p className="ml-auto text-[12px] text-ink-muted max-sm:hidden">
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

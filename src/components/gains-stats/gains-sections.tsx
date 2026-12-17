import { fmtCountFull } from "@/lib/live/format";
import { formatDay, formatGains } from "./format";
import {
	BreakdownTable,
	BuybackTable,
	FeesByChainTable,
	SupplyByChainTable,
} from "./gains-tables";
import {
	type BoardWindow,
	Change,
	capitalized,
	ChartPanel,
	colored,
	Kpi,
	Panel,
	Section,
} from "./gains-ui";
import {
	BURN_COLORS,
	CHAIN_COLORS,
	FEE_COLORS,
	INK_COLOR,
	LONG_COLOR,
	MINT_COLORS,
	NEW_COLOR,
	RETURNING_COLOR,
	SERIES_COLORS,
	SHORT_COLOR,
} from "./palette";

function OpenInterestKpi({ long, short }: { long: number; short: number }) {
	const oi = long + short;
	const longPct = oi > 0 ? Math.round((long / oi) * 100) : 0;
	return (
		<Kpi label="Open interest" value={formatGains(oi, "usd")}>
			<div className="mt-1 flex h-1.5 overflow-hidden rounded-full" aria-hidden>
				<span style={{ width: `${longPct}%`, background: LONG_COLOR }} />
				<span className="flex-1" style={{ background: SHORT_COLOR }} />
			</div>
			<p className="mt-1.5">
				{longPct}% long · {100 - longPct}% short
			</p>
		</Kpi>
	);
}

function supplyNote(change: number | null, period: string): string {
	if (change === null) return "Published once every chain's supply is read";
	const sign = change >= 0 ? "+" : "−";
	return `${sign}${formatGains(Math.abs(change), "gns")} GNS ${period}`;
}

export function KpiStrip({ w }: { w: BoardWindow }) {
	const { view, summary, last, label, period } = w;
	return (
		<div className="mt-6 grid grid-cols-2 rounded-xl border border-rule-strong sm:grid-cols-3 lg:grid-cols-6">
			<Kpi
				label={`Volume · ${label}`}
				value={formatGains(summary.volumeUsd, "usd")}
			>
				<Change
					current={summary.volumeUsd}
					previous={summary.previousVolumeUsd}
					label={label}
				/>
			</Kpi>
			<Kpi
				label={`Fees · ${label}`}
				value={formatGains(summary.feesUsd, "usd")}
			>
				<Change
					current={summary.feesUsd}
					previous={summary.previousFeesUsd}
					label={label}
				/>
			</Kpi>
			<OpenInterestKpi long={view.oiLong[last]} short={view.oiShort[last]} />
			<Kpi
				label="Active traders · 30 days"
				value={fmtCountFull(view.active30d[last])}
			>
				{fmtCountFull(view.active7d[last])} over 7 days
			</Kpi>
			<Kpi
				label={`New traders · ${label}`}
				value={fmtCountFull(summary.newTraders)}
			>
				{fmtCountFull(summary.meanTraders)} traders a day on average
			</Kpi>
			<Kpi
				label="GNS supply"
				value={view.gns ? formatGains(view.gns.supply[last], "gns") : "Not yet"}
			>
				{supplyNote(summary.supplyChangeGns, period)}
			</Kpi>
		</div>
	);
}

export function TradingSection({ w }: { w: BoardWindow }) {
	const { view, days, from, split } = w;
	const volume =
		split === "chain"
			? colored(view.volumeByChain, CHAIN_COLORS, from)
			: colored(view.volumeByCollateral, SERIES_COLORS, from);
	return (
		<Section
			title="Trading"
			intro="Volume is the position size of every open, close, liquidation and resize. Open interest is the long and short open at the end of each UTC day."
		>
			<ChartPanel
				title="Daily volume"
				note={`USD, stacked by ${split}`}
				days={days}
				series={volume}
				kind="stack"
				unit="usd"
			/>
			<ChartPanel
				title="Open interest"
				note="USD at the end of each UTC day"
				days={days}
				series={[
					{ label: "Long", color: LONG_COLOR, values: view.oiLong.slice(from) },
					{
						label: "Short",
						color: SHORT_COLOR,
						values: view.oiShort.slice(from),
					},
				]}
				kind="lines"
				unit="usd"
			/>
		</Section>
	);
}

export function FeesSection({ w }: { w: BoardWindow }) {
	return (
		<Section
			title="Fees"
			intro="Trading and liquidation fees split by where they went, plus holding fees (borrowing and funding) paid to the vaults."
		>
			<ChartPanel
				title="Daily fees by destination"
				note="USD"
				days={w.days}
				series={colored(w.view.feeDestinations, FEE_COLORS, w.from)}
				kind="stack"
				unit="usd"
			/>
			<Panel title="Fees by chain" note={capitalized(w.period)}>
				<div className="overflow-x-auto">
					<FeesByChainTable summary={w.summary} />
				</div>
			</Panel>
		</Section>
	);
}

export function TradersSection({ w }: { w: BoardWindow }) {
	const { view, days, from } = w;
	return (
		<Section
			title="Traders"
			intro="A trader is an address that paid a trading fee. New means its first trade on any of the five chains since August 2025."
		>
			<ChartPanel
				title="Daily traders"
				note="New and returning addresses, all chains"
				days={days}
				series={[
					{
						label: "New",
						color: NEW_COLOR,
						values: view.newTraders.slice(from),
					},
					{
						label: "Returning",
						color: RETURNING_COLOR,
						values: view.returningTraders.slice(from),
					},
				]}
				kind="stack"
				unit="count"
			/>
			<ChartPanel
				title="Active traders"
				note="Distinct addresses over the last 7 and 30 days"
				days={days}
				series={[
					{
						label: "30 days",
						color: INK_COLOR,
						values: view.active30d.slice(from),
					},
					{
						label: "7 days",
						color: NEW_COLOR,
						values: view.active7d.slice(from),
					},
				]}
				kind="lines"
				unit="count"
			/>
		</Section>
	);
}

export function GnsSection({ w }: { w: BoardWindow }) {
	const { view, days, from, summary, period } = w;
	const gns = view.gns;
	if (!gns) return null;
	const mintsBurns = [
		...colored(gns.mints, MINT_COLORS, from),
		...colored(gns.burns, BURN_COLORS, from, -1),
	];
	return (
		<Section
			title="GNS"
			intro="Mints and burns are GNS transfers from or to the zero address, labelled by the other logs of the same transaction. Bridged GNS is burned on one chain and minted on another, so bridge moves are left out of these charts and cancel out in the total supply."
		>
			<ChartPanel
				title="Supply"
				note="GNS at the end of each UTC day, all chains. The axis does not start at zero."
				days={days}
				series={[
					{ label: "Supply", color: INK_COLOR, values: gns.supply.slice(from) },
				]}
				kind="lines"
				unit="gns"
				zeroBaseline={false}
				legend={false}
			>
				<div className="overflow-x-auto">
					<SupplyByChainTable summary={summary} />
				</div>
			</ChartPanel>
			<ChartPanel
				title="Mints and burns"
				note="GNS per day, mints above the line, burns below"
				days={days}
				series={mintsBurns}
				kind="stack"
				unit="gns"
			/>
			<ChartPanel
				title="Buybacks"
				note="USD spent buying GNS back, per day"
				days={days}
				series={[
					{
						label: "Spent",
						color: BURN_COLORS.buyback,
						values: gns.buybackUsd.slice(from),
					},
				]}
				kind="stack"
				unit="usd"
				legend={false}
			/>
			<Panel
				title="Where bought-back GNS went"
				note={`${capitalized(period)}: ${formatGains(summary.buybackUsd, "usd")} spent`}
			>
				<div className="overflow-x-auto">
					<BuybackTable summary={summary} />
				</div>
			</Panel>
		</Section>
	);
}

export function BreakdownSection({ w }: { w: BoardWindow }) {
	const lastDay = formatDay(w.view.days[w.last], true);
	return (
		<section className="mt-12">
			<h2 className="text-[22px] font-bold tracking-tight text-ink">
				{w.split === "chain" ? "By chain" : "By collateral"}
			</h2>
			<p className="mt-1.5 text-sm text-ink-muted">
				{capitalized(w.period)}. Open interest is at the end of {lastDay}.
			</p>
			<div className="mt-3 overflow-x-auto">
				<BreakdownTable summary={w.summary} split={w.split} lastDay={lastDay} />
			</div>
		</section>
	);
}

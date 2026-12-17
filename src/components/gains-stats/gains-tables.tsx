import type { BreakdownRow, WindowSummary } from "@/lib/gains-stats/series";
import { fmtCountFull } from "@/lib/live/format";
import { formatGains } from "./format";
import type { Split } from "./gains-ui";
import { CHAIN_COLORS } from "./palette";

const TH =
	"px-2.5 py-2 text-right text-[10px] font-medium uppercase tracking-[0.14em] text-ink-faint first:text-left";
const TD = "px-2.5 py-2.5 text-right tabular-nums first:text-left";

function ChainDot({ chain }: { chain: string }) {
	return (
		<span
			className="mr-2 inline-block size-2 rounded-full"
			style={{ background: CHAIN_COLORS[chain] }}
			aria-hidden
		/>
	);
}

function share(part: number, whole: number): string {
	return whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "0.0%";
}

export function FeesByChainTable({ summary }: { summary: WindowSummary }) {
	const total = summary.byChain.reduce(
		(a, r) => a + r.tradingFeesUsd + r.holdingFeesUsd,
		0,
	);
	return (
		<table className="w-full border-collapse text-[13px]">
			<thead>
				<tr className="border-b border-rule-strong">
					<th className={TH}>Chain</th>
					<th className={TH}>Trading + liquidation</th>
					<th className={TH}>Holding</th>
					<th className={TH}>Share</th>
				</tr>
			</thead>
			<tbody>
				{summary.byChain.map((r) => (
					<tr key={r.key} className="border-b border-rule">
						<td className={TD}>
							<ChainDot chain={r.chain} />
							{r.label}
						</td>
						<td className={TD}>{formatGains(r.tradingFeesUsd, "usd")}</td>
						<td className={TD}>{formatGains(r.holdingFeesUsd, "usd")}</td>
						<td className={TD}>
							{share(r.tradingFeesUsd + r.holdingFeesUsd, total)}
						</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

export function SupplyByChainTable({ summary }: { summary: WindowSummary }) {
	return (
		<table className="mt-3 w-full border-collapse text-[13px]">
			<thead>
				<tr className="border-b border-rule-strong">
					<th className={TH}>Chain</th>
					<th className={TH}>Supply, GNS</th>
					<th className={TH}>Change</th>
				</tr>
			</thead>
			<tbody>
				{summary.supplyByChain.map((r) => (
					<tr key={r.chain} className="border-b border-rule">
						<td className={TD}>
							<ChainDot chain={r.chain} />
							{r.label}
						</td>
						<td className={TD}>{fmtCountFull(r.supplyGns)}</td>
						<td className={TD}>
							{r.changeGns >= 0 ? "+" : "−"}
							{fmtCountFull(Math.abs(r.changeGns))}
						</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

export function BuybackTable({ summary }: { summary: WindowSummary }) {
	const { burned, treasury, staking } = summary.buybackGns;
	const total = burned + treasury + staking;
	const rows: [string, number][] = [
		["Burned", burned],
		["Treasury", treasury],
		["Stakers", staking],
	];
	return (
		<table className="w-full border-collapse text-[13px]">
			<thead>
				<tr className="border-b border-rule-strong">
					<th className={TH}>Destination</th>
					<th className={TH}>GNS</th>
					<th className={TH}>Share</th>
				</tr>
			</thead>
			<tbody>
				{rows.map(([label, v]) => (
					<tr key={label} className="border-b border-rule">
						<td className={TD}>{label}</td>
						<td className={TD}>{fmtCountFull(v)}</td>
						<td className={TD}>{share(v, total)}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

export function BreakdownTable({
	summary,
	split,
	lastDay,
}: {
	summary: WindowSummary;
	split: Split;
	lastDay: string;
}) {
	const rows: BreakdownRow[] =
		split === "chain" ? summary.byChain : summary.byCollateral;
	const tradersByKey = new Map(
		summary.byChain.map((r) => [r.key, r.tradersLastDay]),
	);
	const max = Math.max(...rows.map((r) => r.volumeUsd), 1);
	return (
		<table className="w-full min-w-[640px] border-collapse text-[13px]">
			<caption className="sr-only">
				Volume, trading fees and open interest by {split}, open interest at the
				end of {lastDay}
			</caption>
			<thead>
				<tr className="border-b border-rule-strong">
					<th className={TH}>{split === "chain" ? "Chain" : "Collateral"}</th>
					<th className={TH}>Volume</th>
					<th className={TH}>Share</th>
					<th className={TH}>Trading fees</th>
					<th className={TH}>Open interest</th>
					{split === "chain" && <th className={TH}>Traders, last day</th>}
				</tr>
			</thead>
			<tbody>
				{rows.map((r) => (
					<tr key={r.key} className="border-b border-rule">
						<td className={TD}>
							<ChainDot chain={r.chain} />
							{r.label}
						</td>
						<td className={TD}>
							{formatGains(r.volumeUsd, "usd")}
							<span
								className="ml-2 inline-block h-1.5 rounded-full bg-ink-faint/35 align-middle"
								style={{ width: `${(r.volumeUsd / max) * 80}px` }}
								aria-hidden
							/>
						</td>
						<td className={TD}>{share(r.volumeUsd, summary.volumeUsd)}</td>
						<td className={TD}>{formatGains(r.tradingFeesUsd, "usd")}</td>
						<td className={TD}>{formatGains(r.oiUsd, "usd")}</td>
						{split === "chain" && (
							<td className={TD}>
								{fmtCountFull(tradersByKey.get(r.key) ?? 0)}
							</td>
						)}
					</tr>
				))}
			</tbody>
		</table>
	);
}

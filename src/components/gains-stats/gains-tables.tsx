import { barProjection } from "@/lib/bar-projection";
import type { BreakdownRow, WindowSummary } from "@/lib/gains-stats/series";
import { fmtCountFull } from "@/lib/live/format";
import { formatGains } from "./format";
import type { Split } from "./gains-ui";
import { CHAIN_COLORS } from "./palette";

const TH =
	"px-2.5 py-2 text-right text-[10px] font-medium uppercase tracking-[0.14em] text-ink-faint first:text-left";
const TD = "px-2.5 py-2.5 text-right tabular-nums first:text-left";
const BAR_PX = 80;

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
	const fees = (r: WindowSummary["byChain"][number]) =>
		r.tradingFeesUsd + r.holdingFeesUsd;
	const rows = [...summary.byChain].sort((a, b) => fees(b) - fees(a));
	const total = rows.reduce((a, r) => a + fees(r), 0);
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
				{rows.map((r) => (
					<tr key={r.key} className="border-b border-rule">
						<td className={TD}>
							<ChainDot chain={r.chain} />
							{r.label}
						</td>
						<td className={TD}>{formatGains(r.tradingFeesUsd, "usd")}</td>
						<td className={TD}>{formatGains(r.holdingFeesUsd, "usd")}</td>
						<td className={TD}>{share(fees(r), total)}</td>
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
					<th className={TH}>Supply, GAINS</th>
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
	const scale = barProjection(rows.map((r) => r.volumeUsd));
	return (
		<table className="w-full min-w-[640px] border-collapse text-[13px]">
			<caption className="sr-only">
				Volume, trading fees and open interest by {split}, open interest at the
				end of {lastDay}
			</caption>
			<thead>
				<tr className="border-b border-rule-strong">
					<th className={TH}>{split === "chain" ? "Chain" : "Collateral"}</th>
					<th className={TH}>{scale.log ? "Volume, log bars" : "Volume"}</th>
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
								className="ml-2 inline-block h-1.5 align-middle"
								style={{ width: `${BAR_PX}px` }}
								aria-hidden
							>
								<span
									className="block h-full rounded-full bg-ink-faint/35"
									style={{ width: `${scale.project(r.volumeUsd) * BAR_PX}px` }}
								/>
							</span>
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

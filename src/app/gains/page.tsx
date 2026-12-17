import Link from "next/link";
import { GainsStatsBoard } from "@/components/gains-stats/gains-stats-board";
import { formatDay, formatGains } from "@/components/gains-stats/format";
import {
	gainsHistoryUrl,
	getGainsView,
} from "@/lib/gains-stats/history-source";
import type { GainsView } from "@/lib/gains-stats/series";
import { safeJsonLd } from "@/lib/jsonld";
import { pageMetadata } from "@/lib/page-metadata";
import { shiftDay } from "@/lib/utc-day";

export const revalidate = 3600;

const DESCRIPTION =
	"Volume, fees, open interest and traders on gTrade across Arbitrum, Polygon, Base, MegaETH and ApeChain, and GNS supply, mints, burns and buybacks, read from on-chain event logs.";

function lede(view: GainsView): string {
	const quarter = view.windows["90d"];
	const arbitrum = quarter.byChain.find((r) => r.chain === "arbitrum");
	const arbitrumShare =
		arbitrum && quarter.volumeUsd > 0
			? Math.round((arbitrum.volumeUsd / quarter.volumeUsd) * 100)
			: null;
	const parts = [
		`As of ${formatDay(view.completeThrough, true)}, gTrade traded ${formatGains(quarter.volumeUsd, "usd")} over ${quarter.days} days`,
	];
	if (arbitrumShare !== null) parts.push(`${arbitrumShare}% of it on Arbitrum`);
	if (
		quarter.supplyChangeGns !== null &&
		Math.round(quarter.supplyChangeGns) !== 0
	) {
		const verb = quarter.supplyChangeGns <= 0 ? "fell" : "rose";
		parts.push(
			`and GNS supply ${verb} by ${formatGains(Math.abs(quarter.supplyChangeGns), "gns")} GNS`,
		);
	}
	return `${parts.join(", ")}.`;
}

export async function generateMetadata(): Promise<import("next").Metadata> {
	const view = await getGainsView();
	return pageMetadata({
		path: "/gains",
		title: "Gains Network stats: gTrade volume, fees, open interest, GNS",
		description: view
			? `${lede(view)} Daily, from on-chain logs.`
			: DESCRIPTION,
	});
}

const breadcrumbLd = {
	"@context": "https://schema.org",
	"@type": "BreadcrumbList",
	itemListElement: [
		{
			"@type": "ListItem",
			position: 1,
			name: "Home",
			item: "https://openchainbench.com/",
		},
		{
			"@type": "ListItem",
			position: 2,
			name: "Perps",
			item: "https://openchainbench.com/perps",
		},
		{
			"@type": "ListItem",
			position: 3,
			name: "Gains Network",
			item: "https://openchainbench.com/gains",
		},
	],
};

function datasetLd(view: GainsView) {
	return {
		"@context": "https://schema.org",
		"@type": "Dataset",
		name: "Gains Network daily stats",
		description: DESCRIPTION,
		url: "https://openchainbench.com/gains",
		temporalCoverage: `${view.days[0]}/${view.completeThrough}`,
		dateModified: view.generatedAt,
		isAccessibleForFree: true,
		distribution: {
			"@type": "DataDownload",
			encodingFormat: "application/json",
			contentUrl: gainsHistoryUrl(),
		},
	};
}

const LAG_DAYS = 2;

function isBehind(completeThrough: string, now: Date): boolean {
	return completeThrough < shiftDay(now.toISOString().slice(0, 10), -LAG_DAYS);
}

const CHIP =
	"inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1 hover:bg-paper-soft/60";

export default async function GainsPage() {
	const view = await getGainsView();
	const historyUrl = gainsHistoryUrl();
	return (
		<article className="mx-auto max-w-[1400px] px-4 py-12 sm:px-6 sm:py-16">
			<script
				type="application/ld+json"
				// biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
				dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
			/>
			{view && (
				<script
					type="application/ld+json"
					// biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
					dangerouslySetInnerHTML={{ __html: safeJsonLd(datasetLd(view)) }}
				/>
			)}
			<header>
				<p className="label-mono text-ink-faint mb-2">Gains Network</p>
				<h1 className="display text-4xl text-ink sm:text-5xl">
					Gains Network stats
				</h1>
				<p className="mt-4 max-w-2xl text-base leading-snug text-ink-soft sm:text-lg">
					Volume, fees, open interest and traders on gTrade across Arbitrum,
					Polygon, Base, MegaETH and ApeChain, and GNS supply, mints, burns and
					buybacks. Every figure is read from the chains&apos; event logs, one
					row per closed UTC day.
				</p>
				{view && (
					<p className="mt-3 max-w-2xl text-sm text-ink-soft">{lede(view)}</p>
				)}
				<div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
					<Link href="/products/gains" className={CHIP}>
						<span className="label-mono text-[10px] text-ink-faint">Venue</span>
						<span className="text-ink">Gains on OpenChainBench →</span>
					</Link>
					<a href={historyUrl} className={CHIP}>
						<span className="label-mono text-[10px] text-ink-faint">Data</span>
						<span className="text-ink">history.json</span>
					</a>
					<Link
						href="/methodology"
						className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 px-3 py-1 text-ink-soft hover:text-ink"
					>
						How OpenChainBench measures
					</Link>
				</div>
			</header>

			{view && isBehind(view.completeThrough, new Date()) && (
				<p className="mt-6 max-w-3xl rounded border-l-4 border-warn bg-warn/10 px-4 py-2.5 text-sm text-ink-soft">
					Figures stop at {formatDay(view.completeThrough, true)}, the last day
					every chain has closed: at least one chain&apos;s later days are still
					being read.
				</p>
			)}
			{view ? (
				<GainsStatsBoard view={view} />
			) : (
				<p className="mt-10 max-w-2xl text-sm text-ink-soft">
					The Gains history file could not be read, so no figure is shown rather
					than a stale or partial one. The file is public at{" "}
					<a href={historyUrl} className="underline">
						{historyUrl}
					</a>
					; this page retries within the hour.
				</p>
			)}

			<h2 className="label-mono mt-12 text-ink-muted">Sources</h2>
			<p className="mt-2 max-w-4xl text-[11px] italic leading-relaxed text-ink-faint">
				Event logs of the Gains diamond, the GNS token, the gToken vaults and
				the GNS bridge on Arbitrum, Polygon, Base, MegaETH and ApeChain, read
				through public RPCs: FeesProcessed, the fee destination events,
				HoldingFeesChargedOnTrade, PairOiAfterV10Updated, MarketExecuted and
				LimitExecuted for collateral prices, OtcExecuted, Transfer, Refilled and
				Depleted. A UTC day is published once it closed two hours ago on every
				chain, and its trading figures never change afterwards. GNS supply
				starts from each token&apos;s current totalSupply() and is walked back
				day by day through mints and burns. Non-stable collaterals are valued at
				the day&apos;s mean execution price. The first FeesProcessed event came
				on 4 August 2025, partway through the day, so figures start on 5
				August 2025.
			</p>
		</article>
	);
}

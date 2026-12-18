import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { WindowSummary } from "@/lib/gains-stats/series";
import { FeesByChainTable } from "./gains-tables";

type ChainRow = WindowSummary["byChain"][number];

function chain(
	chain: ChainRow["chain"],
	label: string,
	tradingFeesUsd: number,
	holdingFeesUsd: number,
): ChainRow {
	return {
		key: chain,
		label,
		chain,
		volumeUsd: 0,
		tradingFeesUsd,
		holdingFeesUsd,
		oiUsd: 0,
		tradersLastDay: 0,
	};
}

const summary: WindowSummary = {
	days: 30,
	volumeUsd: 0,
	previousVolumeUsd: null,
	feesUsd: 0,
	previousFeesUsd: null,
	newTraders: 0,
	meanNewTraders: 0,
	supplyChangeGns: null,
	byChain: [
		chain("arbitrum", "Arbitrum", 218_000, 27_000),
		chain("polygon", "Polygon", 1_300, 826),
		chain("base", "Base", 34_000, 20_000),
		chain("megaeth", "MegaETH", 52, 102),
		chain("apechain", "ApeChain", 0, 0),
	],
	byCollateral: [],
	supplyByChain: [],
};

function renderedLabels(s: WindowSummary): string[] {
	const html = renderToStaticMarkup(<FeesByChainTable summary={s} />);
	const at = (label: string) => html.indexOf(`${label}</td>`);
	const labels = s.byChain.map((r) => r.label);
	expect(labels.every((label) => at(label) > -1)).toBe(true);
	return labels.sort((a, b) => at(a) - at(b));
}

describe("FeesByChainTable", () => {
	test("ranks chains by total fees", () => {
		expect(renderedLabels(summary)).toEqual([
			"Arbitrum",
			"Base",
			"Polygon",
			"MegaETH",
			"ApeChain",
		]);
	});

	test("ranks by trading plus holding, not either alone", () => {
		const split = {
			...summary,
			byChain: [
				chain("arbitrum", "Arbitrum", 100, 0),
				chain("base", "Base", 0, 90),
				chain("polygon", "Polygon", 50, 60),
			],
		};

		expect(renderedLabels(split)).toEqual(["Polygon", "Arbitrum", "Base"]);
	});
});

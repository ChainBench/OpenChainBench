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

describe("FeesByChainTable", () => {
	test("ranks chains by total fees", () => {
		const html = renderToStaticMarkup(
			<FeesByChainTable summary={summary} />,
		);

		const ranked = ["Arbitrum", "Base", "Polygon", "MegaETH", "ApeChain"];
		const order = ranked.map((label) => html.indexOf(`${label}</td>`));
		expect(order.every((at) => at > -1)).toBe(true);
		expect(order).toEqual([...order].sort((a, b) => a - b));
	});
});

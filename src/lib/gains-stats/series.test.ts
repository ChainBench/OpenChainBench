import { describe, expect, test } from "bun:test";
import type { GainsHistory } from "./history-schema";
import { toGainsView } from "./series";

type ChainDay = GainsHistory["chainDays"][number];
type GnsDay = GainsHistory["gnsDays"][number];

function chainDay(
	day: string,
	chain: ChainDay["chain"],
	over: Partial<ChainDay> = {},
): ChainDay {
	return {
		day,
		chain,
		volumeCents: 0,
		tradingFeeCents: 0,
		liquidationFeeCents: 0,
		govFeeCents: 0,
		vaultFeeCents: 0,
		stakerFeeCents: 0,
		triggerFeeCents: 0,
		referralFeeCents: 0,
		holdingFeeCents: 0,
		actions: 0,
		traders: 0,
		newTraders: 0,
		oiLongCents: 0,
		oiShortCents: 0,
		...over,
	};
}

function gnsDay(
	day: string,
	chain: GnsDay["chain"],
	over: Partial<GnsDay> = {},
): GnsDay {
	return {
		day,
		chain,
		supplyMilli: 0,
		vaultMintMilli: 0,
		rewardsMintMilli: 0,
		bridgeInMilli: 0,
		otherMintMilli: 0,
		vaultBurnMilli: 0,
		buybackBurnMilli: 0,
		bridgeOutMilli: 0,
		otherBurnMilli: 0,
		buybackSpentCents: 0,
		buybackToTreasuryMilli: 0,
		buybackToStakingMilli: 0,
		...over,
	};
}

function history(over: Partial<GainsHistory>): GainsHistory {
	return {
		version: 1,
		generatedAt: "2026-12-17T10:00:00Z",
		firstDay: "2026-11-30",
		completeThrough: "2026-12-03",
		chains: [
			{ slug: "arbitrum", name: "Arbitrum", chainId: 42161 },
			{ slug: "megaeth", name: "MegaETH", chainId: 4326 },
		],
		collaterals: [],
		chainDays: [],
		collateralDays: [],
		totalDays: [],
		gnsDays: [],
		...over,
	};
}

describe("toGainsView", () => {
	test("missing chain-day counts zero", () => {
		const view = toGainsView(
			history({
				chainDays: [
					chainDay("2026-12-01", "arbitrum", {
						actions: 1,
						volumeCents: 100_00,
						holdingFeeCents: 2_00,
					}),
					chainDay("2026-12-01", "megaeth", {
						liquidationFeeCents: 4_00,
						oiLongCents: 90_00,
						oiShortCents: 10_00,
					}),
					chainDay("2026-12-03", "arbitrum", {
						volumeCents: 300_00,
						tradingFeeCents: 1_00,
						stakerFeeCents: 50,
					}),
					chainDay("2026-12-03", "megaeth", {
						actions: 1,
						volumeCents: 50_00,
						oiLongCents: 7_00,
						oiShortCents: 3_00,
					}),
				],
			}),
		);

		expect(view?.days).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
		expect(
			view?.volumeByChain.find((s) => s.key === "megaeth")?.values,
		).toEqual([0, 0, 50]);
		const all = view?.windows.all;
		expect(all?.volumeUsd).toBe(450);
		expect(all?.feesUsd).toBe(7);
		expect(all?.byChain.find((r) => r.chain === "megaeth")?.oiUsd).toBe(10);
		expect(view?.oiLong).toEqual([90, 0, 7]);
		expect(view?.oiShort).toEqual([10, 0, 3]);
		expect(
			view?.feeDestinations.find((s) => s.key === "staker")?.values,
		).toEqual([0, 0, 0.5]);
	});

	test("first day starts mid-day and is left out", () => {
		const view = toGainsView(
			history({
				chainDays: [
					chainDay("2026-11-30", "arbitrum", {
						actions: 1,
						volumeCents: 10_00,
						govFeeCents: 30_00,
						holdingFeeCents: 20_00,
					}),
					chainDay("2026-12-01", "arbitrum", {
						actions: 1,
						volumeCents: 100_00,
						govFeeCents: 1_00,
					}),
				],
			}),
		);

		expect(view?.days[0]).toBe("2026-12-01");
		expect(view?.windows.all.volumeUsd).toBe(100);
		expect(view?.windows.all.feesUsd).toBe(0);
		expect(
			view?.feeDestinations.find((s) => s.key === "gov")?.values,
		).toEqual([1, 0, 0]);
	});

	test("history of one partial day, no view", () => {
		expect(
			toGainsView(
				history({ firstDay: "2026-12-03", completeThrough: "2026-12-03" }),
			),
		).toBeNull();
	});

	test("new traders averaged per day", () => {
		const view = toGainsView(
			history({
				totalDays: ["2026-12-01", "2026-12-02", "2026-12-03"].map((day) => ({
					day,
					traders: 100,
					newTraders: 6,
					traders7d: 100,
					traders30d: 100,
				})),
			}),
		);

		expect(view?.windows.all.newTraders).toBe(18);
		expect(view?.windows.all.meanNewTraders).toBe(6);
	});

	test("chain without trades in the window leaves the breakdown", () => {
		const view = toGainsView(
			history({
				firstDay: "2026-08-31",
				chainDays: [
					chainDay("2026-09-10", "megaeth", { actions: 2, volumeCents: 5_00 }),
					chainDay("2026-12-03", "megaeth", { oiLongCents: 7_00 }),
					chainDay("2026-12-03", "arbitrum", { actions: 1, volumeCents: 9_00 }),
				],
			}),
		);

		expect(view?.windows.all.byChain.map((r) => r.chain)).toEqual([
			"arbitrum",
			"megaeth",
		]);
		expect(view?.windows["30d"].byChain.map((r) => r.chain)).toEqual([
			"arbitrum",
		]);
	});

	test("previous window needs full history", () => {
		const days = Array.from({ length: 60 }, (_, i) =>
			new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10),
		);
		const view = toGainsView(
			history({
				firstDay: "2026-09-30",
				completeThrough: days[59],
				chainDays: days.map((d, i) =>
					chainDay(d, "arbitrum", {
						actions: 1,
						volumeCents: i < 30 ? 100 : 200,
						tradingFeeCents: i < 30 ? 10 : 30,
					}),
				),
			}),
		);

		expect(view?.windows["30d"].volumeUsd).toBe(60);
		expect(view?.windows["30d"].previousVolumeUsd).toBe(30);
		expect(view?.windows["30d"].byChain[0].volumeUsd).toBe(60);
		expect(view?.windows["30d"].feesUsd).toBeCloseTo(9);
		expect(view?.windows["30d"].previousFeesUsd).toBeCloseTo(3);
		expect(view?.windows["90d"].days).toBe(60);
		expect(view?.windows["90d"].previousVolumeUsd).toBeNull();
	});

	test("small collaterals fold into Other", () => {
		const symbols = ["USDC", "DAI", "WETH", "GNS", "WAPE", "BtcUSD"];
		const view = toGainsView(
			history({
				collateralDays: symbols.map((collateral, i) => ({
					day: "2026-12-02",
					chain: "arbitrum" as const,
					collateral,
					volumeCents: (10 - i) * 100,
					feeCents: 0,
					oiCents: 0,
				})),
			}),
		);

		expect(view?.volumeByCollateral.map((s) => s.label)).toEqual([
			"USDC",
			"DAI",
			"WETH",
			"GNS",
			"Other",
		]);
		expect(view?.volumeByCollateral[4].values).toEqual([0, 11, 0]);
	});

	test("GNS supply sums chains, bridge excluded", () => {
		const view = toGainsView(
			history({
				gnsDays: [
					gnsDay("2026-12-01", "arbitrum", { supplyMilli: 1_000_000 }),
					gnsDay("2026-12-02", "arbitrum", {
						supplyMilli: 990_000,
						bridgeOutMilli: 5_000,
						buybackBurnMilli: 5_000,
						buybackSpentCents: 12_00,
					}),
					gnsDay("2026-12-02", "megaeth", {
						supplyMilli: 5_000,
						bridgeInMilli: 5_000,
					}),
					gnsDay("2026-12-03", "arbitrum", { supplyMilli: 990_000 }),
					gnsDay("2026-12-03", "megaeth", { supplyMilli: 5_000 }),
				],
			}),
		);

		expect(view?.gns?.supply).toEqual([1000, 995, 995]);
		const burned = view?.gns?.burns
			.flatMap((s) => s.values)
			.reduce((a, b) => a + b, 0);
		const minted = view?.gns?.mints
			.flatMap((s) => s.values)
			.reduce((a, b) => a + b, 0);
		expect(burned).toBe(5);
		expect(minted).toBe(0);
		expect(view?.windows.all.supplyChangeGns).toBe(-5);
		expect(view?.windows.all.buybackUsd).toBe(12);
	});

	test("no GNS rows, no GNS view", () => {
		expect(toGainsView(history({}))?.gns).toBeNull();
	});

	test("GNS waits for every chain's supply", () => {
		const view = toGainsView(
			history({
				gnsDays: [
					gnsDay("2026-12-02", "arbitrum", { supplyMilli: 1_000_000 }),
					gnsDay("2026-12-03", "arbitrum", { supplyMilli: 990_000 }),
				],
			}),
		);

		expect(view?.gns).toBeNull();
		expect(view?.windows["30d"].supplyChangeGns).toBeNull();
		expect(view?.windows["30d"].supplyByChain).toEqual([]);
	});

	test("all-time supply change counts the first day", () => {
		const days = ["2026-12-01", "2026-12-02", "2026-12-03"];
		const view = toGainsView(
			history({
				gnsDays: days.flatMap((d, i) => [
					gnsDay(d, "arbitrum", {
						supplyMilli: 990_000,
						buybackBurnMilli: i === 0 ? 10_000 : 0,
					}),
					gnsDay(d, "megaeth", { supplyMilli: 0 }),
				]),
			}),
		);

		expect(view?.windows.all.supplyChangeGns).toBe(-10);
	});
});

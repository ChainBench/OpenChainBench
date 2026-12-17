import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const milliGns = z.number().int().nonnegative();

const chainSlugSchema = z
	.enum(["arbitrum", "polygon", "base", "megaeth", "apechain"])
	.meta({ id: "ChainSlug" });

const chainSchema = z
	.object({
		slug: chainSlugSchema,
		name: z.string().min(1),
		chainId: z.number().int().positive(),
	})
	.meta({ id: "Chain" });

const collateralSchema = z
	.object({
		chain: chainSlugSchema,
		index: z.number().int().positive(),
		symbol: z.string().min(1),
	})
	.meta({ id: "Collateral" });

const chainDaySchema = z
	.object({
		day,
		chain: chainSlugSchema,
		volumeCents: cents,
		tradingFeeCents: cents,
		liquidationFeeCents: cents,
		govFeeCents: cents,
		vaultFeeCents: cents,
		stakerFeeCents: cents,
		triggerFeeCents: cents,
		referralFeeCents: cents,
		holdingFeeCents: cents,
		actions: count,
		traders: count,
		newTraders: count,
		oiLongCents: cents,
		oiShortCents: cents,
	})
	.meta({ id: "ChainDay" });

const collateralDaySchema = z
	.object({
		day,
		chain: chainSlugSchema,
		collateral: z.string().min(1),
		volumeCents: cents,
		feeCents: cents,
		oiCents: cents,
	})
	.meta({ id: "CollateralDay" });

const totalDaySchema = z
	.object({
		day,
		traders: count,
		newTraders: count,
		traders7d: count,
		traders30d: count,
	})
	.meta({ id: "TotalDay" });

const gnsDaySchema = z
	.object({
		day,
		chain: chainSlugSchema,
		supplyMilli: milliGns,
		vaultMintMilli: milliGns,
		rewardsMintMilli: milliGns,
		bridgeInMilli: milliGns,
		otherMintMilli: milliGns,
		vaultBurnMilli: milliGns,
		buybackBurnMilli: milliGns,
		bridgeOutMilli: milliGns,
		otherBurnMilli: milliGns,
		buybackSpentCents: cents,
		buybackToTreasuryMilli: milliGns,
		buybackToStakingMilli: milliGns,
	})
	.meta({ id: "GnsDay" });

export const historySchema = z.object({
	version: z.literal(1),
	generatedAt: z.iso.datetime(),
	firstDay: day,
	completeThrough: day,
	chains: z.array(chainSchema),
	collaterals: z.array(collateralSchema),
	chainDays: z.array(chainDaySchema),
	collateralDays: z.array(collateralDaySchema),
	totalDays: z.array(totalDaySchema),
	gnsDays: z.array(gnsDaySchema),
});

export type GainsHistory = z.infer<typeof historySchema>;

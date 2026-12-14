import { z } from "zod";
import { cachedFor, decimal, getJson } from "./http";
import { BPS, type Market } from "./markets";
import type { Execution, TradeSide } from "./orderbook";
import { GAINS_VARS_URL, isGainsPair } from "./venues";

const GAINS_PRICES_URL = "https://backend-pricing.eu.gains.trade/charts";
const PERCENT_PRECISION = 1e10;
const TOKEN_PRECISION = 1e18;
const PERCENT = 100;
const BAND_SCALE = 10_000;
const BAND_COUNT = 30;
const BANDS_IN_FIRST_SLOT = 14;
const FIRST_BAND_BIT = BigInt(32);
const BAND_BITS = BigInt(16);
const BAND_MASK = BigInt(0xffff);
const TOTAL_DEPTH_MASK = BigInt(0xffffffff);
const SKEW_DIVIDER = 2;
const SETTLEMENT_COLLATERAL = "USDC";
const MAX_OI_WINDOWS = 100;
const STATE_TTL_MS = 30_000;

const slot = z.string().transform((s) => BigInt(s));
const oiWindow = z.object({ oiLongUsd: decimal, oiShortUsd: decimal });

const gainsImpactVars = z.object({
  pairs: z.array(
    z.object({ from: z.string(), to: z.string(), spreadP: decimal }),
  ),
  pairInfos: z.object({
    pairDepthBands: z.array(
      z.object({
        aboveSlot1: slot,
        aboveSlot2: slot,
        belowSlot1: slot,
        belowSlot2: slot,
      }),
    ),
    pairFactors: z.array(
      z.object({ cumulativeFactor: decimal, exemptOnOpen: z.boolean() }),
    ),
  }),
  depthBandsMapping: z.object({ slot1: slot, slot2: slot }),
  oiWindowsSettings: z.object({
    startTs: decimal,
    windowsDuration: decimal.pipe(z.number().positive()),
    windowsCount: decimal.pipe(z.number().int().positive().max(MAX_OI_WINDOWS)),
  }),
  oiWindows: z.array(z.record(z.string(), oiWindow)),
  collaterals: z.array(
    z.object({
      symbol: z.string(),
      pairSkewDepths: z.array(decimal),
      pairOis: z.array(
        z.object({
          token: z.object({ oiLongToken: decimal, oiShortToken: decimal }),
        }),
      ),
    }),
  ),
});

const gainsPrices = z.object({
  closes: z.array(z.number().positive().nullable()),
});

type GainsImpactVars = z.infer<typeof gainsImpactVars>;
type DepthBands = { totalDepthUsd: number; shares: number[] };

function bandValues(first: bigint, second: bigint): number[] {
  return Array.from({ length: BAND_COUNT }, (_, i) => {
    const [word, offset] = i < BANDS_IN_FIRST_SLOT
      ? [first, FIRST_BAND_BIT + BigInt(i) * BAND_BITS]
      : [second, BigInt(i - BANDS_IN_FIRST_SLOT) * BAND_BITS];
    return Number((word >> offset) & BAND_MASK) / BAND_SCALE;
  });
}

function depthBands(first: bigint, second: bigint): DepthBands {
  return {
    totalDepthUsd: Number(first & TOTAL_DEPTH_MASK),
    shares: bandValues(first, second),
  };
}

function averageBandImpactP(
  sizeUsd: number,
  bands: DepthBands,
  offsetsP: ReadonlyArray<number>,
): number {
  if (bands.totalDepthUsd === 0 || sizeUsd === 0) return 0;
  let remaining = sizeUsd;
  let weighted = 0;
  let prevDepth = 0;
  let prevOffset = 0;
  for (let i = 0; i < BAND_COUNT && remaining > 0; i++) {
    const share = bands.shares[i] ?? 0;
    const offset = offsetsP[i] ?? 0;
    const depth = share * bands.totalDepthUsd;
    if (depth > prevDepth) {
      const available = depth - prevDepth;
      const used = share === 1 ? remaining : Math.min(remaining, available);
      remaining -= used;
      const avg = prevOffset + ((offset - prevOffset) * used) / available / 2;
      weighted += avg * used;
    }
    prevDepth = depth;
    prevOffset = offset;
  }
  return weighted / sizeUsd;
}

function activeOiUsd(
  vars: GainsImpactVars,
  pairIndex: number,
  long: boolean,
  nowS: number,
): number {
  const { startTs, windowsDuration, windowsCount } = vars.oiWindowsSettings;
  const windows = vars.oiWindows[pairIndex];
  if (!windows) throw new Error(`Gains pair ${pairIndex} has no OI windows`);
  const current = Math.floor((nowS - startTs) / windowsDuration);
  let total = 0;
  for (let id = current - windowsCount + 1; id <= current; id++) {
    const w = windows[String(id)];
    if (w) total += (long ? w.oiLongUsd : w.oiShortUsd) / TOKEN_PRECISION;
  }
  return total;
}

function volumeImpactP(
  vars: GainsImpactVars,
  pairIndex: number,
  trade: { long: boolean; sizeUsd: number; nowS: number },
): number {
  const factors = vars.pairInfos.pairFactors[pairIndex];
  const slots = vars.pairInfos.pairDepthBands[pairIndex];
  if (!factors || !slots) {
    throw new Error(`Gains pair ${pairIndex} has no depth bands or factors`);
  }
  if (factors.exemptOnOpen) return 0;
  const bands = trade.long
    ? depthBands(slots.aboveSlot1, slots.aboveSlot2)
    : depthBands(slots.belowSlot1, slots.belowSlot2);
  const { slot1, slot2 } = vars.depthBandsMapping;
  const offsets = bandValues(slot1, slot2);
  const factor = factors.cumulativeFactor / PERCENT_PRECISION || 1;
  const prior = activeOiUsd(vars, pairIndex, trade.long, trade.nowS) * factor;
  const before = averageBandImpactP(prior, bands, offsets);
  const after = averageBandImpactP(prior + trade.sizeUsd, bands, offsets);
  return before + (after - before) / 2;
}

function skewImpactP(
  vars: GainsImpactVars,
  pairIndex: number,
  trade: { long: boolean; sizeToken: number },
): number {
  const collateral = vars.collaterals.find(
    (c) => c.symbol === SETTLEMENT_COLLATERAL,
  );
  const rawDepth = collateral?.pairSkewDepths[pairIndex];
  const oi = collateral?.pairOis[pairIndex]?.token;
  if (rawDepth === undefined || !oi) {
    throw new Error(`Gains has no USDC skew for pair ${pairIndex}`);
  }
  const depth = rawDepth / TOKEN_PRECISION;
  if (depth === 0) return 0;
  const netSkew = (oi.oiLongToken - oi.oiShortToken) / TOKEN_PRECISION;
  const signedSize = trade.long ? trade.sizeToken : -trade.sizeToken;
  return (netSkew + signedSize / 2) / depth / SKEW_DIVIDER;
}

function gainsOpeningCostBps(
  vars: GainsImpactVars,
  pairIndex: number,
  trade: { long: boolean; sizeUsd: number; price: number; nowS: number },
): number {
  const halfSpreadP = (vars.pairs[pairIndex]?.spreadP ?? 0) /
    PERCENT_PRECISION / 2;
  const volumeP = volumeImpactP(vars, pairIndex, trade);
  const direction = trade.long ? 1 : -1;
  const fillPrice = trade.price *
    (1 + (direction * (halfSpreadP + volumeP)) / PERCENT);
  const skewP = skewImpactP(vars, pairIndex, {
    long: trade.long,
    sizeToken: trade.sizeUsd / fillPrice,
  });
  return (halfSpreadP + volumeP + direction * skewP) * PERCENT;
}

const gainsState = cachedFor(STATE_TTL_MS, () =>
  Promise.all([
    getJson(GAINS_VARS_URL, gainsImpactVars),
    getJson(GAINS_PRICES_URL, gainsPrices),
  ]),
);

export async function gainsExecution(
  market: Market,
  trade: { side: TradeSide; sizeUsd: number },
): Promise<Execution> {
  const [vars, prices] = await gainsState(GAINS_VARS_URL);
  const pairIndex = vars.pairs.findIndex(isGainsPair(market));
  const price = prices.closes[pairIndex];
  if (pairIndex < 0 || price === undefined || price === null) {
    throw new Error(`Gains has no price for ${market}`);
  }
  const costBps = gainsOpeningCostBps(vars, pairIndex, {
    long: trade.side === "buy",
    sizeUsd: trade.sizeUsd,
    price,
    nowS: Math.floor(Date.now() / 1000),
  });
  return {
    status: "filled",
    slippageBps: costBps,
    slippageUsd: (trade.sizeUsd * costBps) / BPS,
  };
}

import params from "@/data/perp-high-leverage-params.json";

export type Market = "BTC" | "ETH";
export type Side = "long" | "short";
export type Provenance = "api" | "chain" | "docs";

/**
 * The day the fee and maintenance figures below were read, for every
 * row that does not carry its own `measuredAt`.
 */
export const MEASURED_AT = "2026-10-21";
export const SPREADS_MEASURED_AT = "2026-12-10";

export const MARGIN_RANGE = { min: 1, max: 1_000_000_000, default: 1000 } as const;
export const LEVERAGE_RANGE = { min: 1, max: 1000, default: 500 } as const;
/** The price-move slider, in thousandths of a percent: 0.001% to 2%. */
export const MOVE_RANGE = { min: 1, max: 2000, default: 200 } as const;

const BPS = 1e-4;
const GTRADE_MIN_OPENING_FEES = 5;
const GMX_POSITION_FEE_BPS = { rebalancingLeg: 4, unbalancingLeg: 6 } as const;
const FIXED_LEVERAGE_SPAN = 0.01;

// ── Papertrade ────────────────────────────────────────────────────────────
// Its haircut is its own published formula. The reference notional is a
// constant and not the position size, by design, so the share it takes does
// not vary with how much is traded. The bust buffer is read from
// /state/trading and is an offset BEFORE the zero-equity price, so the room is
// 1/leverage minus the buffer and not the buffer itself.
export const PAPERTRADE = {
  baseRate: params.papertrade.baseRate,
  rateMultiplier: params.papertrade.rateMultiplier,
  referenceNotional: params.papertrade.referenceNotional,
  deadband: params.papertrade.deadbandBps * BPS,
  holdback: {
    bandStart: params.papertrade.holdback.bandStartBps * BPS,
    bandEnd: params.papertrade.holdback.bandEndBps * BPS,
    amplitude: params.papertrade.holdback.amplitude,
    tailExponent: params.papertrade.holdback.tailExponent,
  },
  winFee: params.papertrade.winFee,
  perMarket: {
    BTC: {
      positionMultiplier: params.papertrade.positionMultiplier.BTC,
      bustBuffer: 476_041_580_087_574 / 1e18,
    },
    ETH: {
      positionMultiplier: params.papertrade.positionMultiplier.ETH,
      bustBuffer: 481_304_050_180_130 / 1e18,
    },
  },
} as const;

function papertradeHoldback(move: number): number {
  const { bandStart, bandEnd, amplitude, tailExponent } = PAPERTRADE.holdback;
  if (move <= bandStart || move >= bandEnd) return 0;
  const width = bandEnd - bandStart;
  const u = (move - bandStart) / width;
  return amplitude * width * u ** 2 * (1 - u) ** tailExponent;
}

/**
 * The fraction of a winning move Papertrade hands back, after its deadband,
 * its holdback, its haircut and its 2% win fee. Zero at or below the deadband,
 * and it approaches (1 - baseRate) * (1 - winFee) from below as the move grows.
 */
export function papertradeKeep(market: Market, move: number): number {
  const m = move - PAPERTRADE.deadband - papertradeHoldback(move);
  if (!(m > 0)) return 0;
  const { positionMultiplier } = PAPERTRADE.perMarket[market];
  const scale =
    (1 - PAPERTRADE.baseRate) /
    (1 +
      1 / (m * PAPERTRADE.rateMultiplier) +
      PAPERTRADE.referenceNotional / (1e6 * m * positionMultiplier));
  return (m / move) * scale * (1 - PAPERTRADE.winFee);
}

export function moonKeep(market: Market, notional: number, move: number): number {
  const p = params.moon.payout;
  const scale = (notional / p.liquidityUnitUsd[market]) ** p.sizeExponent * p.referenceMove ** p.moveExponent;
  const toxicity = scale / Math.max(move, p.minMove) ** p.moveExponent;
  return Math.max(p.minPayoutFactor, (1 - p.baseRate) / (1 + toxicity));
}

export const MOON_GAIN_SHARE = {
  least: params.moon.payout.baseRate,
  most: 1 - params.moon.payout.minPayoutFactor,
};

// ── Gains ─────────────────────────────────────────────────────────────────
// getPairLiquidationParams on the Arbitrum diamond gives the threshold as a
// share of collateral: 90% at or below 25x, 75% at or above 60x, interpolated
// linearly between. The x500 degen pairs read 80% flat.
const GAINS_STANDARD_THRESHOLD = {
  startThresholdPct: 90,
  endThresholdPct: 75,
  startLeverage: 25,
  endLeverage: 60,
} as const;

export function gainsStandardThresholdPct(leverage: number): number {
  const { startThresholdPct, endThresholdPct, startLeverage, endLeverage } =
    GAINS_STANDARD_THRESHOLD;
  if (leverage <= startLeverage) return startThresholdPct;
  if (leverage >= endLeverage) return endThresholdPct;
  return (
    startThresholdPct -
    ((leverage - startLeverage) * (startThresholdPct - endThresholdPct)) /
      (endLeverage - startLeverage)
  );
}

type GainFee =
  | { kind: "none" }
  | { kind: "papertradeHaircut" }
  | { kind: "moonPayout" }
  | { kind: "profitShare"; share: number };

type LiquidationPayout =
  | { kind: "equityReturned" }
  | { kind: "forfeit"; mints?: { token: string; perUsd: number } };

type AsterShieldBand = { upTo: number; lostRate: number; maxProfitUsd: number };

const ASTER_SHIELD_BANDS: Record<Market, readonly AsterShieldBand[]> = params.asterShield.bands;

function asterShieldBand(market: Market, leverage: number): AsterShieldBand | undefined {
  return ASTER_SHIELD_BANDS[market].find(({ upTo }) => leverage <= upTo);
}

type BookTier = readonly [notionalUsd: number, bps: number];
type BookTiers = readonly [BookTier, ...BookTier[]];

type NetOiBorrowing = {
  perHourAtMaxOi: number;
  maxOiUsd: number;
  floorShare: number;
  capShare: number;
};

function gainsBorrowing(product: keyof typeof params.gainsBorrowing.maxOiUsd, market: Market): NetOiBorrowing {
  const curve = params.gainsBorrowing;
  return {
    perHourAtMaxOi: curve.feePerBlock[market] * curve.blocksPerHour,
    maxOiUsd: curve.maxOiUsd[product],
    floorShare: curve.floorShare[market],
    capShare: curve.capShare,
  };
}

export type Venue = {
  id: string;
  name: string;
  /**
   * What distinguishes this product from the venue's other one, empty when the
   * venue has only this product. The chain and execution tags carry the rest,
   * so this never repeats them.
   */
  sub: string;
  /**
   * Logo manifest key, and the provider-registry key the official link comes
   * from. Both read the same slug, so a venue cannot show one brand's mark
   * beside another brand's site.
   */
  logoKey: string;
  /** Where the figures in this row were read, not every chain it serves. */
  chain: string;
  /** How a fill happens, which is why some rows carry no spread at all. */
  execution: "Order book" | "Oracle pool" | "House LP" | "Mark price" | "House";
  onGain: GainFee;
  src: Provenance;
  /** Taker fee, in bps of notional, per leg. */
  takerBps: number;
  openFeeOfMargin?: number;
  minFeeNotionalUsd?: number;
  minMarginUsd?: number;
  minNotionalUsd?: number;
  maxNotionalUsd?: Record<Market, number>;
  maxProfitUsd?: (market: Market, leverage: number) => number;
  /**
   * What a taker pays over the mid on each leg, in bps: half the quoted
   * spread. The order-book rows carry perp_fees_spread_bps_tier as read, half
   * the spread plus impact at each trade size. Gains' 0.0100% on-chain pair
   * spread therefore enters as 0.5.
   */
  halfSpreadBps: Record<Market, number | BookTiers>;
  minLeverage: number;
  maxLeverage: Partial<Record<Market, number>>;
  /**
   * True when the cap is not published but implied by the margin requirement
   * eating the whole margin, so it is a limit the venue approaches rather than
   * one it offers: the boundary itself cannot be opened.
   */
  impliedCap?: boolean;
  /** Maintenance requirement as a share of notional. */
  maintenance: (leverage: number, maxLeverage: number, market: Market) => number;
  /** True when the fee is charged inside the liquidation trigger. */
  feeInTrigger: boolean;
  onLiquidation: LiquidationPayout;
  borrowPerHour: Record<Market, number | NetOiBorrowing> | null;
  /**
   * When this row's figures were read, if not MEASURED_AT. Nova's were read a
   * day later, and claiming one date for figures gathered on two is the kind
   * of small untruth this file's provenance fields exist to avoid.
   */
  measuredAt?: string;
  abovePair?: { leverage: number; terms: PairTerms };
};

type PairTerms = Pick<Venue, "takerBps" | "minFeeNotionalUsd" | "maintenance" | "borrowPerHour" | "measuredAt">;

export function venueAt(venue: Venue, leverage: number): Venue {
  const above = venue.abovePair;
  return above !== undefined && leverage > above.leverage ? { ...venue, ...above.terms } : venue;
}

const ASTER_SHIELD: Omit<Venue, "id" | "sub" | "onGain" | "takerBps"> = {
  logoKey: "aster",
  chain: "Off-chain",
  execution: "Mark price",
  name: "Aster",
  src: "api",
  halfSpreadBps: params.asterShield.halfSpreadBps,
  minLeverage: params.asterShield.minLeverage,
  maxLeverage: { BTC: params.asterShield.maxLeverage, ETH: params.asterShield.maxLeverage },
  maintenance: (lev, _mx, market) => (1 - (asterShieldBand(market, lev)?.lostRate ?? 0)) / lev,
  feeInTrigger: false,
  onLiquidation: { kind: "forfeit" },
  borrowPerHour: { BTC: 0, ETH: 0 },
  minMarginUsd: 5,
  maxNotionalUsd: { BTC: 8_000_000, ETH: 5_000_000 },
  maxProfitUsd: (market, lev) => asterShieldBand(market, lev)?.maxProfitUsd ?? Infinity,
  measuredAt: "2026-12-10",
};

export const VENUES: readonly Venue[] = [
  {
    id: "gains-std",
    logoKey: "gains",
    chain: "Arbitrum",
    execution: "Oracle pool",
    name: "Gains",
    sub: "standard pair",
    onGain: { kind: "none" },
    src: "chain",
    takerBps: 3.5,
    minFeeNotionalUsd: 285.715,
    halfSpreadBps: { BTC: 0.5, ETH: 0.5 },
    minLeverage: 1.1,
    maxLeverage: { BTC: 200, ETH: 200 },
    maintenance: (lev) => (100 - gainsStandardThresholdPct(lev)) / 100 / lev,
    feeInTrigger: true,
    onLiquidation: { kind: "forfeit" },
    borrowPerHour: { BTC: 2.28e-6, ETH: 3.42e-6 },
  },
  {
    id: "gains-degen",
    logoKey: "gains",
    chain: "Arbitrum",
    execution: "Oracle pool",
    name: "Gains",
    sub: "degen, 500x to 1000x",
    onGain: { kind: "none" },
    src: "chain",
    takerBps: 2.0,
    minFeeNotionalUsd: 500,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 500,
    maxLeverage: { BTC: 1000, ETH: 1000 },
    maintenance: (lev) => 20 / 100 / lev,
    feeInTrigger: true,
    onLiquidation: { kind: "forfeit" },
    borrowPerHour: { BTC: gainsBorrowing("degen", "BTC"), ETH: gainsBorrowing("degen", "ETH") },
    measuredAt: "2026-12-10",
    abovePair: {
      leverage: 700,
      terms: {
        takerBps: 1.5,
        minFeeNotionalUsd: 666.667,
        maintenance: (lev) => 20 / 100 / lev,
        borrowPerHour: { BTC: gainsBorrowing("x1000", "BTC"), ETH: gainsBorrowing("x1000", "ETH") },
        measuredAt: "2026-12-24",
      },
    },
  },
  {
    // Nova runs the same contract as Gains at a different address, so
    // the thresholds, the standard pair's leverage bounds and the degen
    // pair's fee are identical and only the standard pair's pricing differs.
    // Read on chain
    // 2026-10-22: pairMaxLeverage 200000, pairMinLeverage 1100, liquidation
    // params 90/75 between 25x and 60x, fee index 11 giving 0.050% a leg.
    //
    // The spread is 0 and NOT Gains' 1.0: word 7 of pairs() is the pair
    // spread at 1e10 and reads 100000000 on Gains, 0 on Nova. Copying Gains'
    // value would have overstated Nova's cost per leg by 10%, and the point
    // of this file is that nothing in it is copied.
    id: "nova-std",
    logoKey: "nova-markets",
    chain: "Arbitrum",
    execution: "Oracle pool",
    name: "Nova",
    sub: "standard pair",
    onGain: { kind: "none" },
    src: "chain",
    takerBps: 5.0,
    minFeeNotionalUsd: 1250,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 1.1,
    maxLeverage: { BTC: 200, ETH: 200 },
    maintenance: (lev) => (100 - gainsStandardThresholdPct(lev)) / 100 / lev,
    feeInTrigger: true,
    onLiquidation: { kind: "forfeit" },
    borrowPerHour: { BTC: 1.7122e-5, ETH: 1.7122e-5 },
    measuredAt: "2026-12-18",
  },
  {
    id: "nova-degen",
    logoKey: "nova-markets",
    chain: "Arbitrum",
    execution: "Oracle pool",
    name: "Nova",
    sub: "x500 degen, fixed",
    onGain: { kind: "none" },
    src: "chain",
    takerBps: 2.0,
    minFeeNotionalUsd: 5000,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 500,
    maxLeverage: { BTC: 500, ETH: 500 },
    maintenance: (lev) => 20 / 100 / lev,
    feeInTrigger: true,
    onLiquidation: { kind: "forfeit" },
    borrowPerHour: { BTC: 0, ETH: 0 },
    measuredAt: "2026-12-18",
  },
  {
    id: "nova-1000",
    logoKey: "nova-markets",
    chain: "Arbitrum",
    execution: "Oracle pool",
    name: "Nova",
    sub: "x1000, fixed",
    onGain: { kind: "none" },
    src: "chain",
    takerBps: 1.0,
    minFeeNotionalUsd: 500,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 999.999,
    maxLeverage: { BTC: 1000, ETH: 1000 },
    maintenance: (lev) => 20 / 100 / lev,
    feeInTrigger: true,
    onLiquidation: { kind: "forfeit" },
    borrowPerHour: { BTC: 6.8494e-5, ETH: 6.8494e-5 },
    measuredAt: "2026-12-18",
  },
  {
    id: "papertrade",
    logoKey: "papertrade",
    chain: "HyperEVM",
    execution: "House LP",
    name: "Papertrade",
    sub: "charges on the gain",
    onGain: { kind: "papertradeHaircut" },
    src: "api",
    takerBps: 0,
    minMarginUsd: 10,
    minNotionalUsd: 500,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 1,
    maxLeverage: { BTC: 1000, ETH: 1000 },
    maintenance: (_lev, _mx, market) => PAPERTRADE.perMarket[market].bustBuffer,
    feeInTrigger: false,
    onLiquidation: { kind: "forfeit", mints: { token: "PAPER", perUsd: 10.69 } },
    borrowPerHour: { BTC: 0, ETH: 0 },
    maxNotionalUsd: { BTC: 10_000_000, ETH: 10_000_000 },
    measuredAt: "2026-12-10",
  },
  {
    ...ASTER_SHIELD,
    id: "aster-shield-profit",
    sub: "Shield, 10% of the gain",
    onGain: { kind: "profitShare", share: params.asterShield.profitShare },
    takerBps: 0,
  },
  {
    ...ASTER_SHIELD,
    id: "aster-shield-flat",
    sub: "Shield, flat fee",
    onGain: { kind: "none" },
    takerBps: params.asterShield.flatTakerBps,
  },
  {
    id: "moon",
    logoKey: "moon",
    chain: "Off-chain",
    execution: "House",
    name: "moon.com",
    sub: "1% to open, a cut of the gain",
    onGain: { kind: "moonPayout" },
    src: "docs",
    takerBps: 0,
    openFeeOfMargin: params.moon.openFeeOfMargin,
    maxProfitUsd: () => params.moon.maxProfitUsd,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 1,
    maxLeverage: { BTC: params.moon.maxLeverage, ETH: params.moon.maxLeverage },
    maintenance: () => 0,
    feeInTrigger: false,
    onLiquidation: { kind: "forfeit" },
    borrowPerHour: null,
    measuredAt: "2026-12-10",
  },
  {
    id: "lighter",
    logoKey: "lighter",
    chain: "zkSync rollup",
    execution: "Order book",
    name: "Lighter",
    sub: "",
    onGain: { kind: "none" },
    src: "api",
    takerBps: 0,
    halfSpreadBps: {
      BTC: [[1e3, 0.2919], [1e4, 0.4395], [1e5, 1.017]],
      ETH: [[1e3, 0.3443], [1e4, 0.4687], [1e5, 1.0578], [1e6, 2.6611]],
    },
    minLeverage: 1,
    maxLeverage: { BTC: 50, ETH: 50 },
    maintenance: () => 0.012,
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: { BTC: 0, ETH: 0 },
  },
  {
    // Paradex publishes two taker tiers on the same market, and this row takes
    // the cheaper one on purpose. /v1/markets fee_config reads
    // interactive_fee.taker 0 and both api_fee.taker and rpi_fee.taker 0.0002,
    // so a person clicking in the interface pays nothing to cross and a
    // programmatic order pays 2 bps a leg. A page that prices one leveraged
    // trade for a reader is pricing the interactive path, so that is the one
    // shown. It is stated in the footer because an undeclared choice between
    // two published numbers is the kind of thing that quietly decides a
    // ranking: at 2 bps a leg Paradex's BTC round trip goes from 1.63 bps,
    // its spread alone, to 5.63.
    id: "paradex",
    logoKey: "paradex",
    chain: "Starknet",
    execution: "Order book",
    name: "Paradex",
    sub: "",
    onGain: { kind: "none" },
    src: "api",
    takerBps: 0,
    halfSpreadBps: {
      BTC: [[1e3, 2.1407], [1e4, 2.2724], [1e5, 2.8897]],
      ETH: [[1e3, 2.8223], [1e4, 2.9703], [1e5, 4.8031]],
    },
    minLeverage: 1,
    maxLeverage: { BTC: 50, ETH: 50 },
    maintenance: () => 0.01,
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: { BTC: 0, ETH: 0 },
  },
  {
    id: "extended",
    logoKey: "extended",
    chain: "Starknet",
    execution: "Order book",
    name: "Extended",
    sub: "",
    onGain: { kind: "none" },
    src: "docs",
    takerBps: 3.5,
    halfSpreadBps: {
      BTC: [[1e3, 0.1069], [1e4, 0.108], [1e5, 0.2803], [1e6, 3.1819]],
      ETH: [[1e3, 0.3532], [1e4, 0.6964], [1e5, 2.9747], [1e6, 7.6846]],
    },
    minLeverage: 1,
    maxLeverage: { BTC: 50, ETH: 50 },
    maintenance: () => 0.01,
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: { BTC: 0, ETH: 0 },
    measuredAt: "2026-12-10",
  },
  {
    id: "edgex",
    logoKey: "edgex",
    chain: "StarkEx",
    execution: "Order book",
    name: "edgeX",
    sub: "",
    onGain: { kind: "none" },
    src: "api",
    takerBps: 4.5,
    halfSpreadBps: {
      BTC: [[1e3, 0.2738], [1e4, 0.4241], [1e5, 0.4667], [1e6, 0.7257]],
      ETH: [[1e3, 0.3297], [1e4, 0.6922], [1e5, 0.728], [1e6, 0.8506]],
    },
    minLeverage: 1,
    maxLeverage: { BTC: 100, ETH: 100 },
    maintenance: () => 0.005,
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: { BTC: 0, ETH: 0 },
  },
  {
    id: "hyperliquid",
    logoKey: "hyperliquid",
    chain: "Hyperliquid L1",
    execution: "Order book",
    name: "Hyperliquid",
    sub: "",
    onGain: { kind: "none" },
    src: "docs",
    takerBps: 4.5,
    minNotionalUsd: 10,
    halfSpreadBps: {
      BTC: [[1e3, 0.1056], [1e4, 0.1063], [1e5, 0.1148], [1e6, 1.5834]],
      ETH: [[1e3, 0.3467], [1e4, 0.3475], [1e5, 0.3572], [1e6, 1.9207]],
    },
    minLeverage: 1,
    maxLeverage: { BTC: 40, ETH: 25 },
    maintenance: (_lev, mx) => 1 / (2 * mx),
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: { BTC: 0, ETH: 0 },
  },
  {
    id: "dydx",
    logoKey: "dydx",
    chain: "dYdX Chain",
    execution: "Order book",
    name: "dYdX v4",
    sub: "",
    onGain: { kind: "none" },
    src: "api",
    takerBps: 5,
    halfSpreadBps: {
      BTC: [[1e3, 2.5793], [1e4, 2.7777], [1e5, 7.8835], [1e6, 12.6285]],
      ETH: [[1e3, 3.1514], [1e4, 3.213], [1e5, 8.6502], [1e6, 14.2035]],
    },
    minLeverage: 1,
    maxLeverage: { BTC: 50, ETH: 50 },
    maintenance: () => 0.012,
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: { BTC: 0, ETH: 0 },
  },
  {
    // GMX publishes no leverage cap. Its 200x is 1 / 0.005, the leverage at
    // which the margin requirement equals the whole margin, so a position AT
    // 200x has no room at all and only something strictly below can be opened.
    id: "gmx",
    logoKey: "gmx",
    chain: "Arbitrum",
    execution: "Oracle pool",
    name: "GMX v2",
    sub: "implied cap",
    onGain: { kind: "none" },
    src: "chain",
    takerBps: (GMX_POSITION_FEE_BPS.rebalancingLeg + GMX_POSITION_FEE_BPS.unbalancingLeg) / 2,
    halfSpreadBps: { BTC: 0, ETH: 0 },
    minLeverage: 1,
    maxLeverage: { BTC: 200, ETH: 200 },
    impliedCap: true,
    maintenance: () => 0.005,
    feeInTrigger: false,
    onLiquidation: { kind: "equityReturned" },
    borrowPerHour: null,
  },
];

export const HIGH_LEVERAGE_FLOOR = 500;

export const VENUE_SETS = {
  all: VENUES,
  highLeverage: VENUES.filter(
    (venue) =>
      venue.logoKey !== "nova-markets" &&
      Object.values(venue.maxLeverage).some((mx) => mx >= HIGH_LEVERAGE_FLOOR),
  ),
} as const satisfies Record<string, readonly Venue[]>;

export type VenueSet = keyof typeof VENUE_SETS;

/** Venues deliberately absent, and why. A missing row beats a wrong one. */
export const NOT_SHOWN = [
  {
    name: "Aster order book",
    reason:
      "its leverage-bracket endpoint needs a key, and the only public margin fields contradict the product it advertises",
  },
  {
    name: "Aster 1001x Degen",
    reason:
      "every pair on its BNB Chain and Arbitrum contracts is reduce-only, BTC since 26 May 2026, so no position can be opened",
  },
  {
    name: "Ostium",
    reason:
      "its subgraph publishes two threshold fields and only one matches its documented formula, an unresolved conflict",
  },
] as const;

export function venueLabel(venue: Venue): string {
  return venue.sub ? `${venue.name} ${venue.sub}` : venue.name;
}

function measuredUpToUsd(venue: Venue, market: Market): number {
  const spread = venue.halfSpreadBps[market];
  return typeof spread === "number" ? Infinity : spread[spread.length - 1][0];
}

export function halfSpreadBpsAt(venue: Venue, market: Market, notional: number): number {
  const spread = venue.halfSpreadBps[market];
  if (typeof spread === "number") return spread;
  const i = spread.findIndex(([size]) => notional <= size);
  if (i === -1) return spread[spread.length - 1][1];
  if (i === 0) return spread[0][1];
  const [lowSize, lowBps] = spread[i - 1];
  const [highSize, highBps] = spread[i];
  return lowBps + ((notional - lowSize) / (highSize - lowSize)) * (highBps - lowBps);
}

export function borrowPerHourAt(venue: Venue, market: Market, notional: number): number | null {
  const rate = venue.borrowPerHour?.[market];
  if (rate === undefined) return null;
  if (typeof rate === "number") return rate;
  const share = Math.min(Math.max(notional / rate.maxOiUsd, rate.floorShare), rate.capShare);
  return rate.perHourAtMaxOi * share;
}

/** Taker fee plus half the quoted spread, as a fraction of notional, per leg. */
export function feeLegFraction(venue: Venue, market: Market, notional: number): number {
  return (venue.takerBps + halfSpreadBpsAt(venue, market, notional)) * BPS;
}

function takerLegUsd(venue: Venue, notional: number): number {
  return venue.takerBps * BPS * Math.max(notional, venue.minFeeNotionalUsd ?? 0);
}

function legUsd(venue: Venue, market: Market, notional: number): number {
  return takerLegUsd(venue, notional) + halfSpreadBpsAt(venue, market, notional) * BPS * notional;
}

const SIZE_FIXED_AT_OPEN: ReadonlySet<Venue["execution"]> = new Set(["Oracle pool"]);

function closingNotional(venue: Venue, notional: number, move: number, side: Side): number {
  if (SIZE_FIXED_AT_OPEN.has(venue.execution)) return notional;
  return notional * (side === "long" ? 1 + move : 1 - move);
}

export function minTakerLegUsd(venue: Venue): number | null {
  return venue.minFeeNotionalUsd ? venue.takerBps * BPS * venue.minFeeNotionalUsd : null;
}

function minMarginOf(venue: Venue): number {
  const minLeg = minTakerLegUsd(venue);
  const gtradeMin = minLeg === null ? 0 : GTRADE_MIN_OPENING_FEES * minLeg;
  return Math.max(venue.minMarginUsd ?? 0, gtradeMin);
}

function meetsMinimums(venue: Venue, margin: number, notional: number): boolean {
  return margin >= minMarginOf(venue) && notional >= (venue.minNotionalUsd ?? 0);
}

export function chargesOnGain(venue: Venue): boolean {
  return venue.onGain.kind !== "none";
}

function gainFee(
  venue: Venue,
  market: Market,
  move: number,
  { rawGain, roundTrip, notional }: { rawGain: number; roundTrip: number; notional: number },
): number {
  switch (venue.onGain.kind) {
    case "none":
      return 0;
    case "papertradeHaircut":
      return rawGain * (1 - papertradeKeep(market, move));
    case "moonPayout":
      return rawGain * (1 - moonKeep(market, notional, move));
    case "profitShare":
      return venue.onGain.share * Math.max(0, rawGain - roundTrip);
    default: {
      const unreachable: never = venue.onGain;
      return unreachable;
    }
  }
}

export function maxLeverageOn(venue: Venue, market: Market): number | null {
  return venue.maxLeverage[market] ?? null;
}

export function isOpenAt(venue: Venue, market: Market, leverage: number): boolean {
  const mx = maxLeverageOn(venue, market);
  if (mx === null || leverage < venue.minLeverage) return false;
  return venue.impliedCap ? leverage < mx : leverage <= mx;
}

export type CostRow = {
  venue: Venue;
  open: boolean;
  tooSmall: boolean;
  unmetMinMarginUsd: number | null;
  /** The position cap this trade exceeds, or null when it fits. */
  exceededCapUsd: number | null;
  unmeasuredAboveUsd: number | null;
  maxLeverage: number;
  /** What the venue takes, in dollars, on this trade. */
  cost: number;
  openLeg: number;
  openFeeUsd: number;
  closeLeg: number;
  onGainUsd: number;
  overCapUsd: number;
  /** What is left of the gain after it. */
  net: number;
  /** Cost over raw gain. Above 1 the fees exceed the gain. */
  shareOfGain: number;
  /**
   * Distance from entry to the liquidation trigger, in percent of price, or
   * null when the position has no room at all at this leverage.
   */
  roomPct: number | null;
  marginLostAtLiquidationPct: number | null;
  /** Share of margin the trigger leaves behind, before the closing fee. */
  equityLeftPct: number;
  /** What a flat close costs, in dollars. */
  flatCost: number;
  feesIfLiquidated: number;
};

export type CostModel = {
  margin: number;
  leverage: number;
  market: Market;
  move: number;
  side: Side;
  notional: number;
  rawGain: number;
  /** Open at this leverage, cheapest first. */
  live: CostRow[];
  /** Not open at this leverage, in declaration order. */
  unavailable: CostRow[];
  cheapest: CostRow | null;
  dearest: CostRow | null;
  /** False when even the cheapest venue takes more than the whole gain. */
  anyProfitable: boolean;
  /** The cheapest open venue charging on notional, if any. */
  rival: CostRow | null;
  /**
   * The price move at which Papertrade's haircut equals that rival's round
   * trip, or null when the comparison does not apply. Below it Papertrade
   * takes less, above it the rival does.
   */
  crossoverMove: number | null;
};

const CROSSOVER_SCAN = { from: 1e-7, to: 1, step: 1.0005, bisections: 60 } as const;

/**
 * Where Papertrade's haircut equals a notional-fee round trip.
 *
 * Both sides are proportional to notional, so it cancels: the crossover
 * depends only on the price move and the rival's round trip as a share of
 * notional at that move. Returns the smallest move where
 * `move * (1 - keep(move)) = rivalShareAt(move)`.
 */
export function crossoverMove(market: Market, rivalShareAt: (move: number) => number): number {
  const papertradeBelow = (move: number) =>
    move * (1 - papertradeKeep(market, move)) < rivalShareAt(move);
  let lo: number = CROSSOVER_SCAN.from;
  let hi = lo * CROSSOVER_SCAN.step;
  while (hi < CROSSOVER_SCAN.to && papertradeBelow(hi)) {
    lo = hi;
    hi *= CROSSOVER_SCAN.step;
  }
  for (let i = 0; i < CROSSOVER_SCAN.bisections; i += 1) {
    const mid = (lo + hi) / 2;
    if (papertradeBelow(mid)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

type CostInput = { margin: number; leverage: number; market: Market; move: number; side: Side };

export function tradeCost(
  venue: Venue,
  { market, margin, leverage, move, side }: CostInput,
): {
  roundTrip: number;
  openLeg: number;
  closeLeg: number;
  openFee: number;
  onGainUsd: number;
  overCapUsd: number;
  cost: number;
} {
  const notional = margin * leverage;
  const openLeg = legUsd(venue, market, notional);
  const closeLeg = legUsd(venue, market, closingNotional(venue, notional, move, side));
  const roundTrip = openLeg + closeLeg;
  const openFee = (venue.openFeeOfMargin ?? 0) * margin;
  const rawGain = move * notional;
  const onGainUsd = gainFee(venue, market, move, { rawGain, roundTrip, notional });
  const fees = roundTrip + openFee + onGainUsd;
  const maxProfit = venue.maxProfitUsd?.(market, leverage) ?? Infinity;
  const overCapUsd = Math.max(0, rawGain - fees - maxProfit);
  return { roundTrip, openLeg, closeLeg, openFee, onGainUsd, overCapUsd, cost: fees + overCapUsd };
}

function rivalShareAt(venue: Venue, { market, margin, leverage, side }: CostInput) {
  const notional = margin * leverage;
  const fixedUsd = legUsd(venue, market, notional) + (venue.openFeeOfMargin ?? 0) * margin;
  return (move: number) =>
    (fixedUsd + legUsd(venue, market, closingNotional(venue, notional, move, side))) / notional;
}

function costRow(venue: Venue, input: CostInput): CostRow | null {
  const { margin, leverage, market, move } = input;
  const mx = maxLeverageOn(venue, market);
  if (mx === null) return null;
  const notional = margin * leverage;
  const rawGain = move * notional;
  const offered = isOpenAt(venue, market, leverage);
  const cap = venue.maxNotionalUsd?.[market] ?? Infinity;
  const exceededCapUsd = offered && notional > cap ? cap : null;
  const measuredUpTo = measuredUpToUsd(venue, market);
  const unmeasuredAboveUsd =
    offered && exceededCapUsd === null && notional > measuredUpTo ? measuredUpTo : null;
  const fits = offered && exceededCapUsd === null && unmeasuredAboveUsd === null;
  const takerLeg = takerLegUsd(venue, notional);
  const { cost, openLeg, closeLeg, onGainUsd, overCapUsd } = tradeCost(venue, input);
  const flat = tradeCost(venue, { ...input, move: 0 });
  const legFee = flat.roundTrip / (2 * notional);
  const flatCost = flat.roundTrip + flat.openFee;
  const openFee = flat.openFee;
  const openLegOutsideMargin = venue.feeInTrigger ? 0 : takerLeg;
  const open = fits && meetsMinimums(venue, margin, notional);
  const minMargin = minMarginOf(venue);

  let roomPct: number | null = null;
  let marginLostAtLiquidationPct: number | null = null;
  let equityLeftPct = 0;
  if (open) {
    const mm = venue.maintenance(leverage, mx, market);
    const room = (1 / leverage - mm - (venue.feeInTrigger ? 2 * legFee : 0)) * 100;
    roomPct = room > 0 ? room : null;
    marginLostAtLiquidationPct = roomPct === null ? null : (1 - mm * leverage) * 100;
    if (venue.onLiquidation.kind === "equityReturned" && roomPct !== null) {
      equityLeftPct = Math.max(0, Math.min(1, 1 - (roomPct / 100) * leverage));
    }
  }

  return {
    venue,
    open,
    tooSmall: fits && !open,
    unmetMinMarginUsd: margin < minMargin ? minMargin : null,
    exceededCapUsd,
    unmeasuredAboveUsd,
    maxLeverage: mx,
    cost,
    openLeg,
    openFeeUsd: openFee,
    closeLeg,
    onGainUsd,
    overCapUsd,
    net: rawGain - cost,
    shareOfGain: rawGain > 0 ? cost / rawGain : 0,
    roomPct,
    marginLostAtLiquidationPct,
    equityLeftPct,
    flatCost,
    feesIfLiquidated:
      venue.onLiquidation.kind === "forfeit" ? openLegOutsideMargin + openFee : flatCost,
  };
}

export function computeCostModel(input: CostInput, venues: readonly Venue[] = VENUES): CostModel {
  const { margin, leverage, market, move, side } = input;
  const notional = margin * leverage;
  const rawGain = move * notional;

  const rows = venues.map((venue) => costRow(venueAt(venue, leverage), input)).filter(
    (r): r is CostRow => r !== null,
  );

  const live = rows.filter((r) => r.open).sort((a, b) => b.net - a.net);
  const unavailable = rows.filter((r) => !r.open);
  const cheapest = live[0] ?? null;
  const dearest = live.length > 1 ? live[live.length - 1] : null;
  const papertrade = rows.find((r) => r.venue.id === "papertrade") ?? null;
  const rival = live.find((r) => !chargesOnGain(r.venue)) ?? null;

  return {
    margin,
    leverage,
    market,
    move,
    side,
    notional,
    rawGain,
    live,
    unavailable,
    cheapest,
    dearest,
    anyProfitable: cheapest !== null && cheapest.net > 0,
    rival,
    crossoverMove:
      papertrade?.open && rival ? crossoverMove(market, rivalShareAt(rival.venue, input)) : null,
  };
}

/**
 * Why a venue is absent, phrased from the bound actually crossed. Reading the
 * minimum first said "fixed at 1.1x" for a venue that was in fact capped.
 */
export function unavailableReason(row: CostRow, leverage: number): string {
  const { minLeverage, impliedCap, minNotionalUsd } = row.venue;
  if (row.exceededCapUsd !== null) {
    return `takes positions up to $${row.exceededCapUsd.toLocaleString("en-US")}`;
  }
  if (row.unmeasuredAboveUsd !== null) {
    return `its order book was read up to $${row.unmeasuredAboveUsd.toLocaleString("en-US")} a trade`;
  }
  if (row.tooSmall) {
    return row.unmetMinMarginUsd !== null
      ? `needs at least $${Number(row.unmetMinMarginUsd.toFixed(3))} of margin`
      : `needs a position of at least $${minNotionalUsd}`;
  }
  const mx = row.maxLeverage;
  if (mx - minLeverage < FIXED_LEVERAGE_SPAN) return `fixed at ${mx}x`;
  if (leverage < minLeverage) return `starts at ${minLeverage}x`;
  return impliedCap
    ? `no published cap; the margin requirement bites below ${mx}x`
    : `caps at ${mx}x`;
}

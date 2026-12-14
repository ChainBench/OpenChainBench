import { describe, expect, test } from "bun:test";
import { type GmxMarketState, gmxOpeningCostBps } from "./gmx-execution";

const BTC: GmxMarketState = {
  minPrice: 50412.45988056957,
  maxPrice: 50412.45988056957,
  longOiUsd: 5568174.9902664935,
  shortOiUsd: 5508503.368150959,
  virtualInventoryUsd: null,
  balanceInTokens: true,
  positive: { factor: 3.06708411021549e-8, exponent: 1.627289858594524 },
  negative: { factor: 3.6805009322585884e-8, exponent: 1.627289858594524 },
  maxPositiveFactor: 0.004,
  maxNegativeFactor: 0.005,
};

const SOL: GmxMarketState = {
  minPrice: 62.371636265835974,
  maxPrice: 62.37954120194532,
  longOiUsd: 249129.2307959657,
  shortOiUsd: 264881.4832810936,
  virtualInventoryUsd: 13445.486021806346,
  balanceInTokens: true,
  positive: { factor: 1.0519730362246155e-7, exponent: 1.6293012737928805 },
  negative: { factor: 1.2623676434695387e-7, exponent: 1.6293012737928805 },
  maxPositiveFactor: 0.004,
  maxNegativeFactor: 0.005,
};

describe("gmxOpeningCostBps", () => {
  test.each([
    ["BTC long widening the skew", BTC, true, 10_000, 0.62371],
    ["BTC short narrowing the skew", BTC, false, 10_000, -0.467734],
    ["BTC short flipping the skew", BTC, false, 1_000_000, 1.914573],
    ["BTC long capped at the max impact", BTC, true, 200_000_000, 50],
    ["SOL long with an oracle spread", SOL, true, 10_000, 0.048586],
    ["SOL short past the virtual inventory", SOL, false, 1_000_000, 8.35348],
    ["SOL short capped, plus spread", SOL, false, 200_000_000, 50.633656],
  ] as const)("%s", (_, state, long, sizeUsd, bps) => {
    expect(gmxOpeningCostBps(state, { long, sizeUsd })).toBeCloseTo(bps, 4);
  });
});

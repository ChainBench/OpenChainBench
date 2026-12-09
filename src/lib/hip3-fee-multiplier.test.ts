import { describe, expect, test } from "bun:test";
import { hip3FeeMultiplier } from "@/lib/hip3-fee-multiplier";

type Asset = {
  deployerFeeScale?: string;
  growthMode?: string | null;
  isDelisted?: boolean;
};

function dex(assets: ReadonlyArray<[Asset, number]>) {
  return [
    { universe: assets.map(([asset]) => asset) },
    assets.map(([, volume]) => ({ dayNtlVlm: String(volume) })),
  ];
}

const growth = { deployerFeeScale: "1.0", growthMode: "enabled" };
const standard = { deployerFeeScale: "1.0" };

describe("hip3FeeMultiplier", () => {
  test.each([
    ["growth mode at scale 1", growth, 0.2],
    ["scale below 1", { deployerFeeScale: "0.5" }, 1.5],
    ["scale above 1", { deployerFeeScale: "2.0" }, 4],
    ["no scale", {}, 2],
  ] as const)("%s", (_, asset, expected) => {
    expect(hip3FeeMultiplier(dex([[asset, 100]]))).toBeCloseTo(expected);
  });

  test("takes the rate paid on most of the volume", () => {
    const response = dex([
      [growth, 99],
      [standard, 1],
    ]);
    expect(hip3FeeMultiplier(response)).toBeCloseTo(0.2);
  });

  test("skips a delisted market without shifting the volumes", () => {
    const response = dex([
      [standard, 20],
      [{ deployerFeeScale: "3.0", isDelisted: true }, 30],
      [growth, 10],
    ]);
    expect(hip3FeeMultiplier(response)).toBeCloseTo(2);
  });

  test("weights markets evenly when none traded", () => {
    const response = dex([
      [growth, 0],
      [standard, 0],
      [standard, 0],
    ]);
    expect(hip3FeeMultiplier(response)).toBeCloseTo(2);
  });

  test.each([
    ["every asset delisted", dex([[{ isDelisted: true }, 10]])],
    ["malformed response", { error: "unknown dex" }],
    ["negative fee scale", dex([[{ deployerFeeScale: "-1" }, 10]])],
  ])("%s gives no multiplier", (_, response) => {
    expect(hip3FeeMultiplier(response)).toBeNull();
  });
});

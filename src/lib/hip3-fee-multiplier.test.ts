import { describe, expect, test } from "bun:test";
import { hip3FeeMultiplier } from "@/lib/hip3-fee-multiplier";

type Asset = {
  deployerFeeScale?: string;
  growthMode?: string | null;
  isDelisted?: boolean;
};

function dex(assets: ReadonlyArray<[Asset, number]>) {
  return [
    { universe: assets.map(([asset]) => ({ name: "io:X", ...asset })) },
    assets.map(([, volume]) => ({ dayNtlVlm: String(volume) })),
  ];
}

describe("hip3FeeMultiplier", () => {
  test.each([
    ["growth mode at scale 1", { deployerFeeScale: "1.0", growthMode: "enabled" }, 0.2],
    ["scale below 1", { deployerFeeScale: "0.5" }, 1.5],
    ["scale above 1", { deployerFeeScale: "2.0" }, 4],
    ["no scale", {}, 1],
  ] as const)("%s", (_, asset, expected) => {
    expect(hip3FeeMultiplier(dex([[asset, 100]]))).toBeCloseTo(expected);
  });

  test("weights listed assets by 24h volume", () => {
    const response = dex([
      [{ deployerFeeScale: "1.0", growthMode: "enabled" }, 99],
      [{ deployerFeeScale: "1.0" }, 1],
      [{ deployerFeeScale: "3.0", isDelisted: true }, 1_000],
    ]);
    expect(hip3FeeMultiplier(response)).toBeCloseTo(0.218);
  });

  test("averages evenly when no asset traded", () => {
    const response = dex([
      [{ deployerFeeScale: "1.0", growthMode: "enabled" }, 0],
      [{ deployerFeeScale: "1.0" }, 0],
    ]);
    expect(hip3FeeMultiplier(response)).toBeCloseTo(1.1);
  });

  test.each([
    ["every asset delisted", dex([[{ isDelisted: true }, 10]])],
    ["malformed response", { error: "unknown dex" }],
    ["negative fee scale", dex([[{ deployerFeeScale: "-1" }, 10]])],
  ])("%s gives no multiplier", (_, response) => {
    expect(hip3FeeMultiplier(response)).toBeNull();
  });
});

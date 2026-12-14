import { describe, expect, test } from "bun:test";
import { seriesMapAtNow } from "@/components/time-series-chart/scales";

const HOUR = 3_600_000;
const STEP = 6 * HOUR;
const GENERATED_AT = Date.UTC(2026, 11, 14, 12);

const response = {
  timestamps: [0, 1, 2, 3].map((i) => GENERATED_AT - (3 - i) * STEP),
  providers: [
    { slug: "alchemy", values: [10, 11, 12, 13] },
    { slug: "quicknode", values: [20, null, 22, 23] },
  ],
};

describe("long-range series served from the edge cache", () => {
  test.each([
    ["fresh", 0, { alchemy: [10, 11, 12, 13], quicknode: [20, null, 22, 23] }],
    ["under one step old", 5 * HOUR, { alchemy: [10, 11, 12, 13], quicknode: [20, null, 22, 23] }],
    ["13 hours old", 13 * HOUR, { alchemy: [12, 13, null, null], quicknode: [22, 23, null, null] }],
    ["older than the window", 30 * HOUR, { alchemy: [null, null, null, null], quicknode: [null, null, null, null] }],
  ])("%s keeps its last point at the time it was measured", (_, age, expected) => {
    expect(seriesMapAtNow(response, GENERATED_AT + age)).toEqual(expected);
  });

  test("a response without timestamps is drawn as is", () => {
    const { providers } = response;

    expect(seriesMapAtNow({ providers }, GENERATED_AT + 30 * HOUR)).toEqual({
      alchemy: [10, 11, 12, 13],
      quicknode: [20, null, 22, 23],
    });
  });
});

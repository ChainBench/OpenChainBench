import { describe, expect, test } from "bun:test";
import { niceMax } from "../components/trend-chart";

describe("niceMax", () => {
  test("the peak fills most of the chart", () => {
    for (const peak of [10, 13, 95, 101, 150, 1001, 1100]) {
      const top = niceMax(peak);
      expect(top).toBeGreaterThanOrEqual(peak);
      expect(peak / top).toBeGreaterThan(0.6);
    }
  });

  test("grid labels are whole numbers", () => {
    for (const peak of [0, 1, 9, 13, 101]) expect(Number.isInteger(niceMax(peak) / 4)).toBe(true);
  });
});

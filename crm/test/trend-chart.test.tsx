import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { niceMax, TrendChart } from "../components/trend-chart";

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

describe("TrendChart", () => {
  const draw = (values: (number | null)[]) =>
    renderToStaticMarkup(
      <TrendChart
        points={values.map((value, i) => ({
          day: `2026-03-0${i + 1}`,
          value,
        }))}
        unit="likes"
        recentDays={0}
      />,
    );
  const pointsPerLine = (html: string) =>
    [...html.matchAll(/<polyline points="([^"]*)"/g)]
      .map(([, points]) => points.split(" ").length);

  test("a day without a value breaks the line", () => {
    const html = draw([4, 6, null, 8, 2, 3]);
    expect(pointsPerLine(html)).toEqual([2, 3]);
    expect(html).toContain("peak 8, no value on 1 day");
  });

  test("a day between two gaps is still drawn", () => {
    expect(pointsPerLine(draw([4, 6, null, 8, null]))).toEqual([2, 2]);
  });

  test("a period without any value draws no line", () => {
    const html = draw([null, null, null]);
    expect(pointsPerLine(html)).toEqual([]);
    expect(html).toContain("no value on 3 days");
  });
});

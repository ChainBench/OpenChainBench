import { describe, expect, test } from "bun:test";
import type { XDays } from "@/lib/x-days";
import { coverage, xReport } from "@/lib/x-figures";
import { X_COUNTS, type XCounts } from "@/lib/x-export";

const DAY_MS = 86_400_000;
const START = Date.parse("2026-03-01");

const countsOf = (some: Partial<XCounts>): XCounts => ({
  ...(Object.fromEntries(X_COUNTS.map((key) => [key, 0])) as XCounts),
  ...some,
});

function stored(
  length: number,
  countsAt: (i: number) => Partial<XCounts>,
  { without = [] as number[], downloadedAt = START + 900 * DAY_MS } = {},
): XDays {
  return Object.fromEntries(
    Array.from({ length }, (_, i) => i)
      .filter((i) => !without.includes(i))
      .map((i) => [
        new Date(START + i * DAY_MS).toISOString().slice(0, 10),
        { counts: countsOf(countsAt(i)), downloadedAt },
      ])
      .reverse(),
  );
}

const figure = (days: XDays, length: number, key: string) =>
  xReport(days, length)?.figures.find((f) => f.key === key);

describe("the figures of a period", () => {
  test("the period ends on the last imported day", () => {
    const report = xReport(stored(16, (i) => ({ impressions: i })), 7);
    expect(report).toMatchObject({ from: "2026-03-10", to: "2026-03-16" });
    expect(report?.figures.find((f) => f.key === "impressions"))
      .toMatchObject({ now: 84, previous: 35 });
  });

  test.each([
    ["13 days for 7", 13, 7, []],
    ["a hole in the period", 14, 7, [9]],
    ["a hole in the period before", 14, 7, [2]],
    ["59 days for 30", 59, 30, []],
  ])("no comparison with %s", (_, length, period, without) => {
    const days = stored(length, () => ({ likes: 1 }), { without });
    expect(figure(days, period, "likes")).toMatchObject({ previous: null });
  });

  test("60 days compare 30 with 30", () => {
    const days = stored(60, (i) => ({ likes: i < 30 ? 1 : 2 }));
    expect(figure(days, 30, "likes")).toMatchObject({ now: 60, previous: 30 });
  });

  test("a missing day is a gap in the series, not a zero", () => {
    const report = xReport(
      stored(7, () => ({ likes: 5 }), { without: [3] }),
      7,
    );
    expect(report?.missing).toBe(1);
    expect(report?.seriesOf("likes")).toEqual([
      5, 5, 5, null, 5, 5, 5,
    ].map((value, i) => ({
      day: `2026-03-0${i + 1}`,
      value,
      ...(value === null ? { detail: "not imported" } : {}),
    })));
  });

  test("the engagement rate divides the totals of the period", () => {
    const days = stored(7, (i) =>
      i === 0 ? { impressions: 90, engagements: 9 } : { impressions: 10 });
    expect(figure(days, 7, "engagementRate")?.now).toBeCloseTo(0.06);
  });

  test("without impressions there is no rate", () => {
    const report = xReport(stored(7, () => ({})), 7);
    expect(report?.figures.find((f) => f.key === "engagementRate")?.now)
      .toBeNull();
    expect(report?.seriesOf("engagementRate")[0])
      .toEqual({ day: "2026-03-01", value: null, detail: "no impressions" });
  });

  test("a day is partial until a download made after it ended", () => {
    const partial = (downloadedAt: number) =>
      xReport(stored(7, () => ({}), { downloadedAt }), 7)?.partial;
    expect(partial(START + 7 * DAY_MS - 1)).toEqual(["2026-03-07"]);
    expect(partial(START + 7 * DAY_MS)).toEqual([]);
  });

  test("nothing imported, no report", () => {
    expect(xReport({}, 7)).toBeNull();
  });
});

test("coverage lists each hole once, as a range", () => {
  const days = stored(12, () => ({}), { without: [2, 6, 7, 8] });
  expect(coverage(days)).toEqual({
    from: "2026-03-01",
    to: "2026-03-12",
    missing: 4,
    gaps: [
      { from: "2026-03-03", to: "2026-03-03" },
      { from: "2026-03-07", to: "2026-03-09" },
    ],
  });
});

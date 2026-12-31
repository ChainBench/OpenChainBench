import { describe, expect, test } from "bun:test";
import { hasFigure, isRankedWithFigure, orderByShownRank } from "./appearance-order";

const row = (title: string, rank: number, totalRanked: number, p50 = 5, zeroIsAValue = false) => ({
  rank,
  totalRanked,
  zeroIsAValue,
  benchmark: { title },
  result: { ms: { p50 } },
});
const titles = (rows: { benchmark: { title: string } }[]) => rows.map((r) => r.benchmark.title);

const measured = (rank: number, p50: number, over: Partial<Parameters<typeof hasFigure>[0]> = {}) => ({
  rank,
  result: { ms: { p50 } },
  ...over,
});

describe("figures a product page shows", () => {
  test.each([
    ["a ranked value", measured(2, 5), true, true],
    ["a ranked zero on a bench that counts 0", measured(2, 0, { zeroIsAValue: true }), true, true],
    ["a ranked zero elsewhere", measured(2, 0), false, false],
    ["a labelled row without a rank", measured(0, 5, { result: { ms: { p50: 5 }, unrankedLabel: "Provisional" } }), true, false],
    ["a row of an unranked cohort", measured(0, 5, { unrankedCohort: true }), true, false],
    [
      "a labelled row that is unavailable",
      measured(0, 5, { result: { ms: { p50: 5 }, unrankedLabel: "Provisional", availability: "unavailable" } }),
      false,
      false,
    ],
  ] as const)("%s", (_, appearance, figure, ranked) => {
    expect(hasFigure(appearance)).toBe(figure);
    expect(isRankedWithFigure(appearance)).toBe(ranked);
  });
});

describe("orderByShownRank", () => {
  test("rows without a rank come after every ranked row", () => {
    const rows = [row("Liquidation rate", 0, 4), row("Volume share", 18, 23), row("Fees", 4, 18)];
    expect(titles(orderByShownRank(rows, () => undefined))).toEqual(["Fees", "Volume share", "Liquidation rate"]);
  });

  test("a row that shows a figure but no rank comes last", () => {
    const unranked = { ...row("Provisional", 0, 4), unrankedCohort: true };
    expect(titles(orderByShownRank([unranked, row("Fees", 4, 18)], () => undefined))).toEqual(["Fees", "Provisional"]);
  });

  test("a ranked row with no figure goes last, a measured zero keeps its rank", () => {
    const rows = [row("Warming up", 1, 9, 0), row("Fees", 4, 18), row("Incidents", 2, 9, 0, true)];
    expect(titles(orderByShownRank(rows, () => undefined))).toEqual(["Incidents", "Fees", "Warming up"]);
  });

  test("the larger field, then the title, breaks a tie", () => {
    const rows = [row("Slope", 1, 8), row("B", 1, 13), row("A", 1, 13)];
    expect(titles(orderByShownRank(rows, () => undefined))).toEqual(["A", "B", "Slope"]);
  });

  test("a row ranked on another chain tab takes the rank it shows", () => {
    const rows = [row("Latency", 0, 0), row("Fees", 1, 18), row("Volume", 5, 23)];
    const offPin = (r: { benchmark: { title: string } }) =>
      r.benchmark.title === "Latency" ? { rank: 2, totalRanked: 9 } : undefined;
    expect(titles(orderByShownRank(rows, offPin))).toEqual(["Fees", "Latency", "Volume"]);
  });
});

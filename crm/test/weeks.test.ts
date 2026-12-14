import { describe, expect, test } from "bun:test";
import { weekRows } from "../lib/weeks";

const weeks = [
  { block: 0, visitors: 1618, pageviews: 4129, ai: 13, search: 393 },
  { block: 2, visitors: 1743, pageviews: 3873, ai: 6, search: 616 },
  { block: 1, visitors: 1620, pageviews: 4147, ai: 4, search: 556 },
];
const weekSessions = [
  { block: 0, sessions: 1855, bounced: 1563 },
  { block: 1, sessions: 1850, bounced: 1562 },
];
const weekLoyalty = [
  { block: 0, newVisitors: 1535, returningVisitors: 83, cameBack: 0 },
  { block: 1, newVisitors: 1547, returningVisitors: 73, cameBack: 17 },
  { block: 2, newVisitors: 1679, returningVisitors: 64, cameBack: 18 },
];

const sameDay = (at: string) => ({ weeks: at, weekSessions: at, weekLoyalty: at });

describe("weekRows", () => {
  test("blocks are 7 full days ending the day before the refresh", () => {
    const rows = weekRows({ weeks, weekSessions, weekLoyalty }, sameDay("2026-12-14T00:05:00.000Z"));
    expect(rows.map((r) => [r.start, r.end, r.visitors])).toEqual([
      ["2026-11-23", "2026-11-29", 1743],
      ["2026-11-30", "2026-12-06", 1620],
      ["2026-12-07", "2026-12-13", 1618],
    ]);
  });

  test("the latest week has no came-back figure yet", () => {
    const rows = weekRows({ weeks, weekSessions, weekLoyalty }, sameDay("2026-12-14T00:05:00.000Z"));
    expect(rows.map((r) => r.cameBack)).toEqual([18, 17, null]);
  });

  test("a week missing from a section is unknown, not zero", () => {
    const rows = weekRows({ weeks, weekSessions, weekLoyalty }, sameDay("2026-12-14T00:05:00.000Z"));
    expect(rows[0]).toMatchObject({ sessions: null, bounced: null, newVisitors: 1679 });
    expect(weekRows({ weeks }, sameDay("2026-12-14T00:05:00.000Z"))[1]).toMatchObject({ sessions: null, newVisitors: null, returningVisitors: null, cameBack: null });
  });

  test("a section from another day is unknown", () => {
    const rows = weekRows({ weeks, weekSessions, weekLoyalty }, { weeks: "2026-12-14T00:05:00Z", weekSessions: "2026-12-14T00:06:00Z", weekLoyalty: "2026-12-13T23:50:00Z" });
    expect(rows[2]).toMatchObject({ sessions: 1855, newVisitors: null, returningVisitors: null });
  });
});

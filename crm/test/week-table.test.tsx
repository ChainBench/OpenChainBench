import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WeekByWeek } from "../components/week-table";
import type { Snapshot } from "../lib/snapshot";

const at = "2026-12-14T00:05:00.000Z";
const snap = {
  status: { "traffic.weeks": { at, error: null } },
  traffic: {
    weeks: [
      { block: 0, visitors: 100, pageviews: 200, ai: 1, search: 10 },
      { block: 2, visitors: 50, pageviews: 90, ai: 1, search: 10 },
      { block: 3, visitors: 80, pageviews: 120, ai: 1, search: 10 },
    ],
  },
} as unknown as Snapshot;

describe("WeekByWeek", () => {
  test("a missing week leaves a gap instead of shifting the columns", () => {
    const html = renderToStaticMarkup(<WeekByWeek snap={snap} span="4" hrefFor={(n) => `/audience?wk=${n}`} />);
    expect(html).toContain("15–21 days ago");
    expect(html).toContain("22–28 days ago");
    expect(html).not.toContain("8–14 days ago");
    expect(html).toContain('100<span class="block text-xs"><span class="flat">–</span>');
    expect(html).toContain('50<span class="block text-xs"><span class="down">-38%</span>');
  });
});

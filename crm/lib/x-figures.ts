import type { XDays } from "@/lib/x-days";
import { X_COUNTS, type XCount, type XCounts } from "@/lib/x-export";

export type XFigureKey = XCount | "engagementRate";
export type XFigure = {
  key: XFigureKey;
  now: number | null;
  previous: number | null;
};
type XPoint = { day: string; value: number | null; detail?: string };
type Range = { from: string; to: string };

export const X_FIGURES: readonly XFigureKey[] = [
  "impressions",
  "engagements",
  "engagementRate",
  "profileVisits",
  "newFollows",
  "unfollows",
  "postsCreated",
  "likes",
  "replies",
  "reposts",
  "bookmarks",
  "shares",
  "videoViews",
  "mediaViews",
];

const DAY_MS = 86_400_000;

const addDays = (day: string, n: number) =>
  new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);

const daysUpTo = (last: string, length: number) =>
  Array.from({ length }, (_, i) => addDays(last, i + 1 - length));

export const isOver = (day: string, at: number) =>
  at >= Date.parse(day) + DAY_MS;

function figureOf(counts: XCounts, key: XFigureKey): number | null {
  if (key !== "engagementRate") return counts[key];
  return counts.impressions > 0
    ? counts.engagements / counts.impressions
    : null;
}

const totalOf = (days: XDays, period: string[]) =>
  Object.fromEntries(
    X_COUNTS.map((key) => [
      key,
      period.reduce((sum, day) => sum + (days[day]?.counts[key] ?? 0), 0),
    ]),
  ) as XCounts;

export function xReport(days: XDays, length: number) {
  const last = Object.keys(days).sort().at(-1);
  if (!last) return null;
  const period = daysUpTo(last, length);
  const before = daysUpTo(addDays(last, -length), length);
  const isAbsent = (day: string) => !(day in days);
  const missing = period.filter(isAbsent).length;
  const missingBefore = before.filter(isAbsent).length;
  const compared = missing + missingBefore === 0;
  const total = totalOf(days, period);
  const totalBefore = compared ? totalOf(days, before) : null;
  return {
    from: period[0],
    to: last,
    missing,
    missingBefore,
    compared,
    partial: (compared ? [...before, ...period] : period).filter(
      (day) => day in days && !isOver(day, days[day].downloadedAt),
    ),
    figures: X_FIGURES.map((key): XFigure => ({
      key,
      now: figureOf(total, key),
      previous: totalBefore && figureOf(totalBefore, key),
    })),
    seriesOf: (key: XFigureKey): XPoint[] =>
      period.map((day) => {
        if (isAbsent(day)) return { day, value: null, detail: "not imported" };
        const { counts, downloadedAt } = days[day];
        const value = figureOf(counts, key);
        if (value === null) return { day, value, detail: "no impressions" };
        return isOver(day, downloadedAt)
          ? { day, value }
          : { day, value, detail: "partial day" };
      }),
  };
}

export type XReport = NonNullable<ReturnType<typeof xReport>>;

export function coverage(days: XDays) {
  const known = Object.keys(days).sort();
  if (known.length === 0) return null;
  const gaps: Range[] = known.slice(1).flatMap((day, i) => {
    const expected = addDays(known[i], 1);
    return day === expected ? [] : [{ from: expected, to: addDays(day, -1) }];
  });
  const [from, to] = [known[0], known[known.length - 1]];
  const span = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  return { from, to, missing: span - known.length, gaps };
}

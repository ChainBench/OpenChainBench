import type { Traffic } from "@/lib/traffic";

export type WeekRow = {
  block: number;
  start: string;
  end: string;
  visitors: number;
  pageviews: number;
  ai: number;
  search: number;
  sessions: number | null;
  bounced: number | null;
  newVisitors: number | null;
  returningVisitors: number | null;
  cameBack: number | null;
};

export type WeekSectionTimes = { weeks?: string | null; weekSessions?: string | null; weekLoyalty?: string | null };

const DAY_MS = 86_400_000;
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function weekRows(t: Partial<Pick<Traffic, "weeks" | "weekSessions" | "weekLoyalty">>, at: WeekSectionTimes): WeekRow[] {
  const day = at.weeks?.slice(0, 10);
  const today = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(today)) return [];
  const sameDay = <T extends { block: number }>(rows: T[] | undefined, stamp: string | null | undefined) => new Map(stamp?.slice(0, 10) === day ? (rows ?? []).map((r) => [r.block, r]) : []);
  const sessions = sameDay(t.weekSessions, at.weekSessions);
  const loyalty = sameDay(t.weekLoyalty, at.weekLoyalty);
  return [...(t.weeks ?? [])]
    .sort((a, b) => b.block - a.block)
    .map((w) => {
      const s = sessions.get(w.block);
      const l = loyalty.get(w.block);
      return {
        block: w.block,
        start: isoDay(today - 7 * (w.block + 1) * DAY_MS),
        end: isoDay(today - (7 * w.block + 1) * DAY_MS),
        visitors: w.visitors,
        pageviews: w.pageviews,
        ai: w.ai,
        search: w.search,
        sessions: s?.sessions ?? null,
        bounced: s?.bounced ?? null,
        newVisitors: l?.newVisitors ?? null,
        returningVisitors: l?.returningVisitors ?? null,
        cameBack: w.block === 0 ? null : (l?.cameBack ?? null),
      };
    });
}

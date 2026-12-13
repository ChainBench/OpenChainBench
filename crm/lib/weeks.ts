import type { Traffic } from "@/lib/traffic";

export type WeekRow = {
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

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function weekRows(t: Partial<Pick<Traffic, "weeks" | "weekSessions" | "weekLoyalty">>, asOf: string): WeekRow[] {
  const today = Date.parse(`${asOf.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(today)) return [];
  const sessions = new Map((t.weekSessions ?? []).map((s) => [s.block, s]));
  const loyalty = new Map((t.weekLoyalty ?? []).map((l) => [l.block, l]));
  return [...(t.weeks ?? [])]
    .sort((a, b) => b.block - a.block)
    .map((w) => {
      const s = sessions.get(w.block);
      const l = loyalty.get(w.block);
      return {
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

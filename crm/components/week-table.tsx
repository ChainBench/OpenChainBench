import Link from "next/link";
import { Delta, Empty, fmtDay, fmtInt, fmtPct, Spark } from "@/components/ui";
import type { Snapshot } from "@/lib/snapshot";
import { weekRows, type WeekRow } from "@/lib/weeks";

type Metric = {
  label: string;
  hint?: string;
  value: (w: WeekRow) => number | null;
  show: (v: number) => string;
  change: "relative" | "points" | "points-lower-is-better";
  knownAfterWeek?: true;
};

const ratio = (a: number | null, b: number | null) => (a == null || b == null || b <= 0 ? null : a / b);

const GROUPS: { group: string; metrics: Metric[] }[] = [
  {
    group: "Traffic",
    metrics: [
      {
        label: "Visitors",
        value: (w) => w.visitors,
        show: fmtInt,
        change: "relative",
      },
      {
        label: "Pageviews",
        value: (w) => w.pageviews,
        show: fmtInt,
        change: "relative",
      },
      {
        label: "Sessions",
        value: (w) => w.sessions,
        show: fmtInt,
        change: "relative",
      },
      {
        label: "Pages per visitor",
        value: (w) => ratio(w.pageviews, w.visitors),
        show: (v) => v.toFixed(2),
        change: "relative",
      },
      {
        label: "Bounce rate",
        hint: "sessions with a single page",
        value: (w) => ratio(w.bounced, w.sessions),
        show: (v) => fmtPct(v),
        change: "points-lower-is-better",
      },
    ],
  },
  {
    group: "Loyalty",
    metrics: [
      {
        label: "New visitors",
        hint: "first visit ever in that week",
        value: (w) => w.newVisitors,
        show: fmtInt,
        change: "relative",
      },
      {
        label: "Returning visitors",
        hint: "share of the week's visitors seen in an earlier week",
        value: (w) => ratio(w.returningVisitors, w.visitors),
        show: (v) => fmtPct(v, 1),
        change: "points",
      },
      {
        label: "Came back the next week",
        hint: "share of the week's new visitors seen again the 7 days after",
        value: (w) => ratio(w.cameBack, w.newVisitors),
        show: (v) => fmtPct(v, 1),
        change: "points",
        knownAfterWeek: true,
      },
    ],
  },
  {
    group: "Acquisition",
    metrics: [
      {
        label: "From search",
        value: (w) => w.search,
        show: fmtInt,
        change: "relative",
      },
      {
        label: "From AI assistants",
        value: (w) => w.ai,
        show: fmtInt,
        change: "relative",
      },
    ],
  },
];

const span = (w: WeekRow) => (w.start.slice(5, 7) === w.end.slice(5, 7) ? `${fmtDay(w.start, { month: false })}–${fmtDay(w.end)}` : `${fmtDay(w.start)} – ${fmtDay(w.end)}`);

function Points({ now, prev, lowerIsBetter }: { now: number; prev: number; lowerIsBetter: boolean }) {
  const pts = (now - prev) * 100;
  if (Math.abs(pts) < 0.05) return <span className="flat">0 pt</span>;
  const good = lowerIsBetter ? pts < 0 : pts > 0;
  return (
    <span className={good ? "up" : "down"}>
      {pts > 0 ? "+" : "−"}
      {Math.abs(pts).toFixed(1)} pt
    </span>
  );
}

function Change({ m, now, prev }: { m: Metric; now: number | null; prev: number | null }) {
  if (now == null || prev == null) return <span className="flat">–</span>;
  if (m.change === "relative") return <Delta now={now} prev={prev} />;
  return <Points now={now} prev={prev} lowerIsBetter={m.change === "points-lower-is-better"} />;
}

function WeekTable({ rows, shown }: { rows: WeekRow[]; shown: number }) {
  const chronological = rows.filter((w) => w.block < shown);
  const cols = [...chronological].reverse();
  const byBlock = new Map(rows.map((w) => [w.block, w]));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="border-b text-xs" style={{ borderColor: "var(--line)", color: "var(--muted)" }}>
            <th className="px-4 py-2.5 text-left font-medium">Metric</th>
            <th className="px-2 py-2.5 text-left font-medium">Trend</th>
            {cols.map((w) => (
              <th key={w.start} className="whitespace-nowrap px-3 py-2.5 text-right font-medium" style={w.block === 0 ? { color: "var(--ink)", background: "var(--accent-soft)" } : undefined}>
                {span(w)}
                <span className="block font-normal" style={{ color: "var(--faint)" }}>
                  {w.block === 0 ? "last 7 days" : `${w.block * 7 + 1}–${(w.block + 1) * 7} days ago`}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {GROUPS.map(({ group, metrics }) => [
            <tr key={group}>
              <td colSpan={cols.length + 2} className="px-4 pb-1 pt-4 text-xs" style={{ color: "var(--faint)" }}>
                {group}
              </td>
            </tr>,
            ...metrics.map((m) => <MetricRow key={m.label} m={m} cols={cols} byBlock={byBlock} chronological={chronological} />),
          ])}
        </tbody>
      </table>
    </div>
  );
}

function MetricRow({ m, cols, byBlock, chronological }: { m: Metric; cols: WeekRow[]; byBlock: Map<number, WeekRow>; chronological: WeekRow[] }) {
  return (
    <tr
      className="border-b"
      style={{
        borderColor: "color-mix(in srgb, var(--line) 55%, transparent)",
      }}
    >
      <td className="min-w-56 px-4 py-2">
        {m.label}
        {m.hint && (
          <span className="block text-xs" style={{ color: "var(--faint)" }}>
            {m.hint}
          </span>
        )}
      </td>
      <td className="w-24 px-2 py-2">
        <Spark series={chronological.map(m.value).filter((v): v is number => v != null)} height={22} width={80} />
      </td>
      {cols.map((w) => (
        <WeekCell key={w.start} m={m} week={w} before={byBlock.get(w.block + 1)} latest={w.block === 0} />
      ))}
    </tr>
  );
}

function WeekCell({ m, week, before, latest }: { m: Metric; week: WeekRow; before: WeekRow | undefined; latest: boolean }) {
  const v = m.value(week);
  return (
    <td className="px-3 py-2 text-right" style={latest ? { background: "color-mix(in srgb, var(--accent) 6%, transparent)" } : undefined}>
      {v == null ? (
        <span className="text-xs" style={{ color: "var(--faint)" }}>
          {latest && m.knownAfterWeek ? "known in 7 days" : "–"}
        </span>
      ) : (
        <>
          {m.show(v)}
          <span className="block text-xs">
            <Change m={m} now={v} prev={before ? m.value(before) : null} />
          </span>
        </>
      )}
    </td>
  );
}

export const WEEK_SPANS = [4, 8, 12] as const;

export function WeekByWeek({ snap, span, hrefFor }: { snap: Snapshot; span: string | undefined; hrefFor: (n: number) => string }) {
  const rows = weekRows(snap.traffic, {
    weeks: snap.status["traffic.weeks"]?.at,
    weekSessions: snap.status["traffic.weekSessions"]?.at,
    weekLoyalty: snap.status["traffic.weekLoyalty"]?.at,
  });
  const shown = WEEK_SPANS.find((n) => String(n) === span) ?? WEEK_SPANS[0];
  return (
    <section className="panel mb-6">
      <div className="flex flex-wrap items-center gap-3 px-4 pb-2 pt-3">
        <h2 className="text-sm font-semibold">Week by week</h2>
        <span className="text-xs" style={{ color: "var(--muted)" }}>
          each column is 7 full days ending yesterday; the line below a figure compares it with the week before
        </span>
        <nav className="seg ml-auto" aria-label="Weeks shown">
          {WEEK_SPANS.map((n) => (
            <Link key={n} href={hrefFor(n)} aria-current={n === shown ? "true" : undefined} scroll={false}>
              {n} weeks
            </Link>
          ))}
        </nav>
      </div>
      {rows.length > 0 ? <WeekTable rows={rows} shown={shown} /> : <Empty text="No weekly data yet: it appears after the next refresh." />}
      {rows.length > 0 && rows[0].block < shown && (
        <p className="px-4 py-2 text-xs" style={{ color: "var(--faint)" }}>
          PostHog history starts on {rows[0].start}: the first week counts every visitor as new.
        </p>
      )}
    </section>
  );
}

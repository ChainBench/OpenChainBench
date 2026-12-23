import Link from "next/link";
import { Shell } from "@/components/shell";
import { TrendChart } from "@/components/trend-chart";
import {
  Delta,
  bannerStyle,
  fmtDay,
  fmtDays,
  fmtInt,
  fmtPct,
  plural,
} from "@/components/ui";
import { readSnapshot } from "@/lib/snapshot";
import { type XDaysRead, xDays } from "@/lib/x-days";
import {
  X_FIGURES,
  type XFigure,
  type XFigureKey,
  type XReport,
  coverage,
  xReport,
} from "@/lib/x-figures";
import { parseWindow, withWindow } from "@/lib/window";
import { ImportForm } from "./import-form";

export const dynamic = "force-dynamic";

const PERIODS = [7, 30] as const;
const MUTED = { color: "var(--muted)" };
const LABELS: Record<XFigureKey, string> = {
  impressions: "Impressions",
  engagements: "Engagements",
  engagementRate: "Engagement rate",
  profileVisits: "Profile visits",
  newFollows: "New follows",
  unfollows: "Unfollows",
  postsCreated: "Posts created",
  likes: "Likes",
  replies: "Replies",
  reposts: "Reposts",
  bookmarks: "Bookmarks",
  shares: "Shares",
  videoViews: "Video views",
  mediaViews: "Media views",
};

const format = (key: XFigureKey, value: number | null) =>
  key === "engagementRate" ? fmtPct(value, 1) : fmtInt(value);

const utcTime = (ms: number) => {
  const iso = new Date(ms).toISOString();
  return `${fmtDays(iso, iso)}, ${iso.slice(11, 16)} UTC`;
};

function HowToImport() {
  return (
    <>
      <p>No X figures yet.</p>
      <ol className="mb-2 mt-2 list-decimal space-y-1 pl-5" style={MUTED}>
        <li>
          On a computer, sign in to X as @OpenChainBench and open{" "}
          <a href="https://x.com/i/account_analytics" target="_blank"
            rel="noopener noreferrer" className="underline">
            x.com/i/account_analytics
          </a>.
        </li>
        <li>On the Overview tab, choose the period, up to one year.</li>
        <li>
          Click the download icon at the top right. X saves
          account_overview_analytics.csv.
        </li>
        <li>Import that file here without editing it.</li>
      </ol>
    </>
  );
}

function Imported({ read }: { read: Extract<XDaysRead, { kind: "ready" }> }) {
  const covered = coverage(read.days);
  if (!covered || read.importedAt === null) return <HowToImport />;
  const gaps = covered.gaps.map(({ from, to }) => fmtDays(from, to));
  return (
    <>
      <p>Last import: {utcTime(read.importedAt)}</p>
      <p style={MUTED}>
        Days covered: {fmtDays(covered.from, covered.to)},{" "}
        {gaps.length === 0
          ? "none missing"
          : `${covered.missing} missing: ${gaps.join("; ")}`}
      </p>
    </>
  );
}

function UnreadableNotice() {
  return (
    <div role="alert" className="panel px-4 py-3 text-sm"
      style={bannerStyle("var(--bad)")}>
      <p>The stored X figures cannot be read.</p>
      <p className="mt-0.5 text-xs" style={MUTED}>
        Imports are blocked so that nothing is overwritten. The file is
        x-days.json on the volume of the CRM; the Railway logs say what is
        wrong with it. Repair it, or move it away to start again from an
        import, then reload this page.
      </p>
    </div>
  );
}

function Comparison({ figure }: { figure: XFigure }) {
  const { key, now, previous } = figure;
  if (previous === null) return null;
  const signed = key !== "engagementRate" && key !== "unfollows";
  return (
    <span className="mt-0.5 block text-xs">
      {signed && now !== null ? <Delta now={now} prev={previous} /> : null}
      <span style={MUTED}> vs {format(key, previous)}</span>
    </span>
  );
}

function FigureTabs({ figures, shown, href }: {
  figures: XFigure[];
  shown: XFigureKey;
  href: (key: XFigureKey) => string;
}) {
  return (
    <nav aria-label="Figures" className={"grid grid-cols-2 gap-px border-b " +
      "bg-[var(--line)] xl:grid-cols-7"}
      style={{ borderColor: "var(--line)" }}>
      {figures.map((figure) => {
        const current = figure.key === shown;
        return (
          <Link key={figure.key} href={href(figure.key)} scroll={false}
            aria-current={current ? "true" : undefined}
            className={"tab block bg-[var(--panel)] px-4 pb-3 pt-3.5 " +
              "-outline-offset-2! hover:bg-[var(--panel-2)]"}>
            <span className="block text-xs"
              style={{ color: current ? "var(--ink)" : "var(--muted)" }}>
              {LABELS[figure.key]}
            </span>
            <span className={"mt-0.5 block text-2xl font-semibold " +
              "tabular-nums [overflow-wrap:anywhere]"}>
              {format(figure.key, figure.now)}
            </span>
            <Comparison figure={figure} />
          </Link>
        );
      })}
    </nav>
  );
}

function periodNotes(report: XReport, length: number): string[] {
  const { missing, missingBefore, partial, compared } = report;
  const notes: string[] = [];
  if (missing > 0) {
    const imported = length - missing;
    const covered = imported === 1
      ? "only imported day"
      : `${imported} imported days`;
    notes.push(`Totals cover the ${covered} of ${length}.`);
  }
  if (!compared) {
    const absent = missing + missingBefore;
    notes.push(
      `No comparison yet: ${absent} of the ${length * 2} days it needs ` +
        `${absent === 1 ? "is" : "are"} not imported.`,
    );
  }
  if (partial.length > 0) {
    const days = partial.length > 3
      ? plural(partial.length, "day")
      : partial.map((day) => fmtDay(day)).join(", ");
    notes.push(
      `Partial figures for ${days}: not over in UTC when the file was ` +
        "downloaded. Import a later file to complete them.",
    );
  }
  return notes;
}

function DayTable({ report, shown }: { report: XReport; shown: XFigureKey }) {
  return (
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer py-1 pointer-coarse:py-3.5"
        style={MUTED}>
        {LABELS[shown]} by day
      </summary>
      <table className="data mt-1 max-w-md">
        <thead>
          <tr>
            <th scope="col">Day (UTC)</th>
            <th scope="col" className="num">{LABELS[shown]}</th>
          </tr>
        </thead>
        <tbody>
          {report.seriesOf(shown).toReversed().map((point) => (
            <tr key={point.day}>
              <td>{fmtDay(point.day, { weekday: true })}</td>
              <td className="num">
                {point.value === null ? null : format(shown, point.value)}
                {point.detail ? (
                  <span style={MUTED}> {point.detail}</span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Figures({ report, length, shown, href }: {
  report: XReport;
  length: number;
  shown: XFigureKey;
  href: (key: XFigureKey) => string;
}) {
  const isRate = shown === "engagementRate";
  const points = report.seriesOf(shown).map((point) => ({
    ...point,
    value: isRate && point.value !== null
      ? Math.round(point.value * 1000) / 10
      : point.value,
  }));
  return (
    <section aria-label="Figures of the period" className="panel overflow-clip">
      <FigureTabs figures={report.figures} shown={shown} href={href} />
      <div className="px-4 pb-3 pt-4 text-xs" style={MUTED}>
        <p>
          {LABELS[shown]} per day, {fmtDays(report.from, report.to)}
          {isRate ? ", in %" : ""}
        </p>
        {periodNotes(report, length).map((note) => <p key={note}>{note}</p>)}
        <div className="mt-3">
          <TrendChart points={points} recentDays={0}
            unit={isRate ? "% engagement rate" : LABELS[shown].toLowerCase()} />
        </div>
        <DayTable report={report} shown={shown} />
        <p className="mt-3">
          Figures as X counts them for the whole account. Engagement rate:
          engagements divided by impressions. The file from X has no follower
          total and no link clicks. Days are taken as UTC days, which X does
          not document.
        </p>
      </div>
    </section>
  );
}

export default async function XPage({ searchParams }: {
  searchParams: Promise<{
    refresh?: string;
    w?: string;
    d?: string;
    m?: string;
  }>;
}) {
  const [snap, read, sp] =
    await Promise.all([readSnapshot(), xDays.read(), searchParams]);
  const w = parseWindow(sp.w);
  const length = PERIODS.find((n) => String(n) === sp.d) ?? PERIODS[0];
  const shown = X_FIGURES.find((key) => key === sp.m) ?? X_FIGURES[0];
  const href = (days: number, key: XFigureKey) => {
    const query = new URLSearchParams();
    if (days !== PERIODS[0]) query.set("d", String(days));
    if (key !== X_FIGURES[0]) query.set("m", key);
    return withWindow(query.size > 0 ? `/x?${query}` : "/x", w);
  };
  const report = read.kind === "ready" ? xReport(read.days, length) : null;
  return (
    <Shell current="/x" snapshot={snap} refreshFlag={sp.refresh} window={w}
      period={{
        caption: report ? fmtDays(report.from, report.to) : "",
        options: PERIODS.map((days) => ({
          label: `${days} d`,
          href: href(days, shown),
          current: days === length,
        })),
      }}>
      {read.kind === "ready" ? (
        <ImportForm canUndo={read.canUndo}>
          <Imported read={read} />
        </ImportForm>
      ) : (
        <UnreadableNotice />
      )}
      {report ? (
        <Figures report={report} length={length} shown={shown}
          href={(key) => href(length, key)} />
      ) : null}
    </Shell>
  );
}

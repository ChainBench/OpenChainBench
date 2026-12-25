import { Shell } from "@/components/shell";
import { Empty, Kpi, fmtDays, fmtInt } from "@/components/ui";
import {
  NEWCOMER_DAYS,
  type Contributions,
  type Contributor,
  type PullRequest,
  contributions,
  firstOpenedAt,
  pullRequestsUrl,
} from "@/lib/github";
import { type SectionStatus, readSnapshot } from "@/lib/snapshot";
import { parseWindow, withWindow } from "@/lib/window";

export const dynamic = "force-dynamic";

const PERIODS = [7, 30, null] as const;
type Period = (typeof PERIODS)[number];

const dayOf = (at: string) => fmtDays(at, at);

function periodText(pulls: PullRequest[], days: Period): string {
  if (days !== null) return `, opened in the last ${days} days`;
  const first = firstOpenedAt(pulls);
  return first === null ? "" : `, since ${dayOf(first)}`;
}

function captionOf(
  pulls: PullRequest[] | null,
  days: Period,
  status: SectionStatus | undefined,
): string {
  const outdatedAt = pulls !== null && status?.error ? status.at : null;
  return "GitHub pull requests from outside the team" +
    periodText(pulls ?? [], days) +
    (outdatedAt ? `, as of ${dayOf(outdatedAt)}` : "");
}

function emptyText(
  pulls: PullRequest[] | null,
  days: Period,
  failed: boolean,
): string {
  if (pulls === null) {
    return failed
      ? "GitHub did not answer. The next refresh tries again."
      : "No GitHub figures yet. They arrive with the next refresh.";
  }
  return pulls.length === 0 || days === null
    ? "No pull request from outside the team yet."
    : `No pull request opened in the last ${days} days.`;
}

function Figures({ figures, days }: {
  figures: Contributions;
  days: Period;
}) {
  const { contributors, newcomers, opened, merged, open, closed } = figures;
  const newDays = days ?? NEWCOMER_DAYS;
  const withMerge = contributors.filter((c) => c.merged > 0).length;
  return (
    <section aria-label="Figures of the period"
      className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
      <Kpi label="Contributors" value={fmtInt(contributors.length)}
        sub={`${fmtInt(withMerge)} with a merged PR`} />
      <Kpi label={`New, last ${newDays} days`} value={fmtInt(newcomers)}
        sub={`first PR opened in the last ${newDays} days`} />
      <Kpi label="PRs opened" value={fmtInt(opened)}
        sub={`${fmtInt(closed)} closed without merge`} />
      <Kpi label="PRs merged" value={fmtInt(merged)}
        sub={`${fmtInt(open)} open`} />
    </section>
  );
}

function Count({ value }: { value: number }) {
  return (
    <td className="num"
      style={value === 0 ? { color: "var(--faint)" } : undefined}>
      {fmtInt(value)}
    </td>
  );
}

function ContributorTable({ contributors }: { contributors: Contributor[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="data mt-2 whitespace-nowrap">
        <thead>
          <tr>
            <th scope="col">GitHub account</th>
            <th scope="col" className="num">PRs</th>
            <th scope="col" className="num">Merged</th>
            <th scope="col" className="num">Open</th>
            <th scope="col" className="num">Closed</th>
            <th scope="col" className="num">First PR</th>
            <th scope="col" className="num">Last PR</th>
          </tr>
        </thead>
        <tbody>
          {contributors.map((c) => (
            <tr key={c.login}>
              <td>
                <a href={pullRequestsUrl(c.login)} target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2">
                  {c.login}
                </a>
              </td>
              <Count value={c.opened} />
              <Count value={c.merged} />
              <Count value={c.open} />
              <Count value={c.closed} />
              <td className="num">{dayOf(c.firstAt)}</td>
              <td className="num">{dayOf(c.lastAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function ContributorsPage({ searchParams }: {
  searchParams: Promise<{
    refresh?: string;
    w?: string;
    d?: string | string[];
  }>;
}) {
  const [snap, sp] = await Promise.all([readSnapshot(), searchParams]);
  const w = parseWindow(sp.w);
  const days = PERIODS.find((n) => String(n) === sp.d) ?? null;
  const pulls = snap.pullRequests;
  const status: SectionStatus | undefined = snap.status.github;
  const now = status?.at ? Date.parse(status.at) : Date.now();
  const figures = pulls && contributions(pulls, { days, now });
  return (
    <Shell current="/contributors" snapshot={snap} refreshFlag={sp.refresh}
      window={w}
      period={{
        caption: captionOf(pulls, days, status),
        options: PERIODS.map((n) => ({
          label: n === null ? "All" : `${n} d`,
          href: withWindow(
            n === null ? "/contributors" : `/contributors?d=${n}`,
            w,
          ),
          current: n === days,
        })),
      }}>
      {figures ? <Figures figures={figures} days={days} /> : null}
      <section className="panel p-4">
        <h2 className="label">By contributor</h2>
        {figures && figures.contributors.length > 0
          ? <ContributorTable contributors={figures.contributors} />
          : <Empty text={emptyText(pulls, days, status?.error != null)} />}
      </section>
    </Shell>
  );
}

import Link from "next/link";
import { MANUAL_COOLDOWN_MINUTES, REFRESH_MINUTES, snapshotAgeMinutes, type Snapshot } from "@/lib/snapshot";
import { WINDOW_KEYS, WINDOWS, withWindow, type ReportWindow } from "@/lib/window";

type NavItem = { href: string; label: string };

const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Traffic",
    items: [
      { href: "/", label: "Overview" },
      { href: "/pages", label: "Pages" },
      { href: "/audience", label: "Audience" },
      { href: "/x", label: "X" },
    ],
  },
  { group: "Conversion", items: [{ href: "/actions", label: "Actions" }] },
  {
    group: "Community",
    items: [{ href: "/contributors", label: "Contributors" }],
  },
  {
    group: "Operations",
    items: [
      { href: "/health", label: "Data health" },
      { href: "/server", label: "Server" },
      { href: "/costs", label: "Costs" },
    ],
  },
  { group: "Admin", items: [{ href: "/api-access", label: "API access" }] },
];

export function fmtAge(min: number | null): string {
  if (min == null) return "never";
  if (min < 1) return "just now";
  if (min < 90) return `${Math.round(min)} min ago`;
  if (min < 48 * 60) return `${(min / 60).toFixed(1)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

function needsAttention(href: string, s: Snapshot): boolean {
  if (href !== "/health") return false;
  const b = s.benches;
  return Boolean((b && b.stale + b.expired > 0) || (s.harness && s.harness.down.length > 0));
}

function RefreshNotice({ flag }: { flag: string | string[] | undefined }) {
  if (typeof flag !== "string" || flag === "") return null;
  return (
    <p className="panel mb-4 px-3 py-2 text-xs" style={{ color: "var(--muted)" }}>
      {flag === "ok" && "Refreshed."}
      {flag === "joined" && "A refresh was already running; this is its result."}
      {flag === "errors" && "Refreshed; some sections failed and kept their previous values (see below)."}
      {flag === "partial" && "Refresh stopped early (PostHog rate limit or local budget); the remaining sections kept their previous values."}
      {flag.startsWith("cooldown:") && `Last refresh is too recent; try again in ${flag.split(":")[1]} min.`}
    </p>
  );
}

export type PagePeriod = {
  caption: string;
  options: { label: string; href: string; current: boolean }[];
};

export function Shell({
  current,
  view,
  snapshot,
  refreshFlag,
  window: w,
  period,
  children,
}: {
  current: string;
  view?: string;
  snapshot: Snapshot;
  refreshFlag?: string | string[];
  window: ReportWindow;
  period?: PagePeriod;
  children: React.ReactNode;
}) {
  const age = snapshotAgeMinutes(snapshot);
  const errors = Object.entries(snapshot.status).filter(([, s]) => s.error);
  const canRefresh = age == null || age >= MANUAL_COOLDOWN_MINUTES;
  const title = NAV.flatMap((g) => g.items).find((i) => i.href === current)?.label ?? "";
  const { caption, options } = period ?? {
    caption: w.key === "24h"
      ? "Last 24 h vs the 24 h before"
      : "Last 7 days vs the 7 before",
    options: WINDOW_KEYS.map((k) => ({
      label: WINDOWS[k].label,
      href: withWindow(view ? `${current}?${view}` : current, WINDOWS[k]),
      current: w.key === k,
    })),
  };
  return (
    <div className="md:grid md:grid-cols-[208px_minmax(0,1fr)]">
      <aside className="side flex flex-col gap-5 border-b px-3 py-4 text-sm md:sticky md:top-0 md:h-screen md:border-r md:border-b-0" style={{ borderColor: "var(--line)" }}>
        <Link href={withWindow("/", w)} className="mono px-2 text-base font-semibold">
          OCB <span style={{ color: "var(--accent)" }}>CRM</span>
        </Link>
        <nav className="grid grid-cols-2 gap-4 md:grid-cols-1" aria-label="Sections">
          {NAV.map(({ group, items }) => (
            <div key={group}>
              <p className="mb-1 px-2 text-xs" style={{ color: "var(--faint)" }}>
                {group}
              </p>
              {items.map((i) => (
                <Link key={i.href} href={withWindow(i.href, w)} aria-current={current === i.href ? "page" : undefined}>
                  {i.label}
                  {needsAttention(i.href, snapshot) && <span className="dot" style={{ background: "var(--warn)" }} title="Stale benches or scrape targets down" />}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="grid gap-2 px-2 text-xs md:mt-auto" style={{ color: "var(--muted)" }}>
          <p title={snapshot.refreshedAt ?? ""}>
            Data from {fmtAge(age)}
            <br />
            {age != null && age < REFRESH_MINUTES ? `next refresh in ${Math.max(1, Math.round(REFRESH_MINUTES - age))} min` : `refreshes every ${REFRESH_MINUTES} min`}
          </p>
          <p style={{ color: "var(--faint)" }}>
            PostHog {snapshot.budget.used}/{snapshot.budget.limit} queries this hour
          </p>
          <form action={withWindow("/api/refresh", w)} method="post">
            <button type="submit" disabled={!canRefresh} className="btn w-full disabled:opacity-40" title={canRefresh ? "Run every loader now" : `Available ${MANUAL_COOLDOWN_MINUTES} min after the last refresh`}>
              Refresh now
            </button>
          </form>
          <form action="/api/logout" method="post">
            <button type="submit" className="text-xs underline-offset-2 hover:underline" style={{ color: "var(--faint)" }}>
              Log out
            </button>
          </form>
        </div>
      </aside>

      <main className="min-w-0 px-4 pb-16 pt-5 md:px-7">
        <header className="mb-4 flex flex-wrap items-center gap-3">
          <h1 className="text-lg font-semibold">{title}</h1>
          <span className="text-sm" style={{ color: "var(--muted)" }}>
            {caption}
          </span>
          <nav className="seg ml-auto" aria-label="Reporting window">
            {options.map((o) => (
              <Link key={o.label} href={o.href}
                aria-current={o.current ? "true" : undefined}>
                {o.label}
              </Link>
            ))}
          </nav>
        </header>
        <RefreshNotice flag={refreshFlag} />
        {!snapshot.posthogConfigured && (
          <p className="panel mb-4 px-3 py-2 text-xs" style={{ color: "var(--warn)" }}>
            PostHog is not configured on this deployment (POSTHOG_PERSONAL_API_KEY, POSTHOG_PROJECT_ID). Traffic sections are empty; data health still works.
          </p>
        )}
        {errors.length > 0 && (
          <details className="panel mb-4 px-3 py-2 text-xs" style={{ color: "var(--muted)" }}>
            <summary style={{ color: "var(--warn)" }}>
              {errors.length} section{errors.length > 1 ? "s" : ""} failed on the last refresh (previous values shown)
            </summary>
            <ul className="mono mt-2 space-y-1">
              {errors.map(([k, s]) => (
                <li key={k}>
                  {k}: {s.error}
                </li>
              ))}
            </ul>
          </details>
        )}
        {children}
      </main>
    </div>
  );
}

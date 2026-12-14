import Link from "next/link";
import { Shell } from "@/components/shell";
import { TopList } from "@/components/top-list";
import { Delta, fmtInt } from "@/components/ui";
import { SECTION_LABEL } from "@/lib/channels";
import { pageTable, parsePageQuery, type PageQuery, type PageSort } from "@/lib/page-table";
import { readSnapshot, trafficFor } from "@/lib/snapshot";
import { SITE_ORIGIN } from "@/lib/site";
import { sectionTotals, type PageRow } from "@/lib/traffic";
import { parseWindow, withWindow, type ReportWindow } from "@/lib/window";

export const dynamic = "force-dynamic";

const MOVERS = 5;
const MOVER_MIN_VISITORS = 3;
const ENTRY_ROWS = 15;

type Params = {
  refresh?: string;
  w?: string;
  q?: string;
  section?: string;
  sort?: string;
  all?: string;
  p?: string;
};

function queryString(query: PageQuery, change: Partial<PageQuery>): string {
  const next = { ...query, page: 1, ...change };
  const q = new URLSearchParams();
  if (next.q) q.set("q", next.q);
  if (next.section) q.set("section", next.section);
  if (next.sort !== "visitors") q.set("sort", next.sort);
  if (next.all) q.set("all", "1");
  if (next.page > 1) q.set("p", String(next.page));
  return q.toString();
}

function queryHref(query: PageQuery, w: ReportWindow, change: Partial<PageQuery>): string {
  const s = queryString(query, change);
  return withWindow(s ? `/pages?${s}` : "/pages", w);
}

export default async function PagesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const [snap, sp] = await Promise.all([readSnapshot(), searchParams]);
  const w = parseWindow(sp.w);
  const t = trafficFor(snap, w.key);
  const pages = t.pages ?? [];
  const query = parsePageQuery(sp);
  const table = pageTable(pages, query);
  const sections = sectionTotals(pages).filter((s) => s.visitors > 0);
  const moved = pages.filter((p) => p.visitors >= MOVER_MIN_VISITORS || p.prevVisitors >= MOVER_MIN_VISITORS);
  const gains = [...moved]
    .sort((a, b) => b.visitors - b.prevVisitors - (a.visitors - a.prevVisitors))
    .filter((p) => p.visitors > p.prevVisitors)
    .slice(0, MOVERS);
  const losses = [...moved]
    .sort((a, b) => a.visitors - a.prevVisitors - (b.visitors - b.prevVisitors))
    .filter((p) => p.visitors < p.prevVisitors)
    .slice(0, MOVERS);
  const href = (change: Partial<PageQuery>) => queryHref(query, w, change);
  const maxVisitors = Math.max(1, ...table.rows.map((p) => p.visitors));

  return (
    <Shell current="/pages" view={queryString(query, {})} snapshot={snap} refreshFlag={sp.refresh} window={w}>
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Movers title="Biggest gains" rows={gains} w={w} />
        <Movers title="Biggest losses" rows={losses} w={w} />
      </div>

      <section className="panel">
        <Toolbar query={query} w={w} sections={sections} href={href} />

        {table.rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm" style={{ color: "var(--faint)" }}>
            {pages.length === 0 ? "No page data yet." : "No page matches this filter."}{" "}
            {pages.length > 0 && (
              <Link href={withWindow("/pages", w)} className="underline">
                Clear the filter
              </Link>
            )}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="border-b text-xs" style={{ borderColor: "var(--line)", color: "var(--muted)" }}>
                  <th className="px-4 py-2 text-left font-medium">Page</th>
                  <th className="px-3 py-2 text-left font-medium">Section</th>
                  <SortHeader label="Visitors" sort="visitors" query={query} href={href} />
                  <SortHeader label={`Change, ${w.deltaLabel}`} sort="change" query={query} href={href} />
                  <SortHeader label="Pageviews" sort="pageviews" query={query} href={href} />
                  <th className="px-4 py-2 text-right font-medium">Views per visitor</th>
                </tr>
              </thead>
              <tbody>
                {table.rows.map((p) => (
                  <tr
                    key={p.path}
                    className="border-b hover:bg-[var(--panel-2)]"
                    style={{
                      borderColor: "color-mix(in srgb, var(--line) 55%, transparent)",
                    }}
                  >
                    <td className="max-w-0 py-1.5 pl-3 pr-3" style={{ width: "50%" }}>
                      <div className="bar-row mono truncate px-1.5 leading-6" title={p.path}>
                        <span
                          className="bar"
                          style={{
                            width: `${(p.visitors / maxVisitors) * 100}%`,
                          }}
                        />
                        <a href={`${SITE_ORIGIN}${p.path}`} target="_blank" rel="noreferrer" className="hover:underline">
                          {p.path}
                        </a>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5" style={{ color: "var(--muted)" }}>
                      {SECTION_LABEL[p.section]}
                    </td>
                    <td className="px-3 py-1.5 text-right">{fmtInt(p.visitors)}</td>
                    <td className="px-3 py-1.5 text-right">
                      <Delta now={p.visitors} prev={p.prevVisitors} />
                    </td>
                    <td className="px-3 py-1.5 text-right">{fmtInt(p.pageviews)}</td>
                    <td className="px-4 py-1.5 text-right" style={{ color: "var(--muted)" }}>
                      {p.visitors > 0 ? (p.pageviews / p.visitors).toFixed(1) : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Pager table={table} query={query} href={href} />
      </section>

      <div className="mt-4">
        <TopList
          title="Entry pages"
          note="first page of a session"
          columns={["Page", "Sessions", "Section"]}
          rows={(t.entries ?? []).slice(0, ENTRY_ROWS).map((e) => ({
            key: e.path,
            label: e.path,
            value: e.sessions,
            aside: <span className="flat">{SECTION_LABEL[e.section]}</span>,
          }))}
          empty="No session data yet."
        />
      </div>
    </Shell>
  );
}

function SortHeader({ label, sort, query, href }: { label: string; sort: PageSort; query: PageQuery; href: (c: Partial<PageQuery>) => string }) {
  const active = query.sort === sort;
  return (
    <th className="px-3 py-2 text-right font-medium" aria-sort={active ? "descending" : undefined}>
      <Link href={href({ sort })} style={active ? { color: "var(--ink)" } : undefined} className="hover:underline">
        {label}
        {active ? " ↓" : ""}
      </Link>
    </th>
  );
}

function Movers({ title, rows, w }: { title: string; rows: PageRow[]; w: ReportWindow }) {
  return (
    <section className="panel pb-2">
      <div className="flex items-baseline justify-between px-4 pb-1 pt-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-xs" style={{ color: "var(--muted)" }}>
          visitors, {w.prevLabel} → {w.label}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs" style={{ color: "var(--faint)" }}>
          No page moved by {MOVER_MIN_VISITORS} visitors or more.
        </p>
      ) : (
        rows.map((p) => (
          <div key={p.path} className="grid grid-cols-[minmax(0,1fr)_auto_4rem] items-center gap-3 px-4 py-1 text-sm tabular-nums">
            <span className="mono truncate" title={p.path}>
              {p.path}
            </span>
            <span className="text-xs" style={{ color: "var(--muted)" }}>
              {fmtInt(p.prevVisitors)} → {fmtInt(p.visitors)}
            </span>
            <span className="text-right">
              <Delta now={p.visitors} prev={p.prevVisitors} />
            </span>
          </div>
        ))
      )}
    </section>
  );
}

type Href = (change: Partial<PageQuery>) => string;

function Toolbar({ query, w, sections, href }: { query: PageQuery; w: ReportWindow; sections: ReturnType<typeof sectionTotals>; href: Href }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3" style={{ borderColor: "var(--line)" }}>
      <form action="/pages" method="get" className="mr-2">
        {query.section && <input type="hidden" name="section" value={query.section} />}
        {query.sort !== "visitors" && <input type="hidden" name="sort" value={query.sort} />}
        {query.all && <input type="hidden" name="all" value="1" />}
        {w.key !== "7d" && <input type="hidden" name="w" value={w.key} />}
        <input
          type="search"
          name="q"
          defaultValue={query.q}
          placeholder="Filter by path, e.g. solana"
          aria-label="Filter pages by path"
          className="w-64 rounded-md border px-2.5 py-1.5 text-sm"
          style={{ background: "var(--bg)", borderColor: "var(--line)" }}
        />
      </form>
      <Link href={href({ section: null })} className="chip" aria-current={query.section ? undefined : "true"}>
        All sections
      </Link>
      {sections.map((s) => (
        <Link key={s.section} href={href({ section: s.section })} className="chip" aria-current={query.section === s.section ? "true" : undefined}>
          {SECTION_LABEL[s.section]} <span className="flat">{fmtInt(s.pages)}</span>
        </Link>
      ))}
    </div>
  );
}

function Pager({ table, query, href }: { table: ReturnType<typeof pageTable>; query: PageQuery; href: Href }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm" style={{ color: "var(--muted)" }}>
      <span>
        {table.total > 0 && `${fmtInt(table.from)}–${fmtInt(table.from + table.rows.length - 1)} of ${fmtInt(table.total)} pages`}
        {table.hidden > 0 && (
          <>
            {" · "}
            <Link href={href({ all: true })} className="underline underline-offset-2">
              show {fmtInt(table.hidden)} with no visit in the window
            </Link>
          </>
        )}
        {query.all && (
          <>
            {" · "}
            <Link href={href({ all: false })} className="underline underline-offset-2">
              hide pages with no visit
            </Link>
          </>
        )}
      </span>
      <span className="flex gap-2">
        <Link className="btn" href={href({ page: table.page - 1 })} aria-disabled={table.page <= 1 ? "true" : undefined}>
          Previous
        </Link>
        <Link className="btn" href={href({ page: table.page + 1 })} aria-disabled={table.page >= table.pageCount ? "true" : undefined}>
          Next
        </Link>
      </span>
    </div>
  );
}

import { SECTION_LABEL, type Section } from "@/lib/channels";
import type { PageRow } from "@/lib/traffic";

const PAGE_SORTS = ["visitors", "change", "pageviews"] as const;
export type PageSort = (typeof PAGE_SORTS)[number];

export type PageQuery = { q: string; section: Section | null; sort: PageSort; all: boolean; page: number };

const PAGE_SIZE = 25;

const isSection = (s: string | undefined): s is Section => s != null && Object.hasOwn(SECTION_LABEL, s);

type Param = string | string[] | undefined;
const single = (v: Param): string | undefined => (typeof v === "string" ? v : undefined);

export function parsePageQuery(raw: { q?: Param; section?: Param; sort?: Param; all?: Param; p?: Param }): PageQuery {
  const sp = { q: single(raw.q), section: single(raw.section), sort: single(raw.sort), all: single(raw.all), p: single(raw.p) };
  const page = Number.parseInt(sp.p ?? "", 10);
  return {
    q: (sp.q ?? "").trim().toLowerCase(),
    section: isSection(sp.section) ? sp.section : null,
    sort: PAGE_SORTS.find((s) => s === sp.sort) ?? "visitors",
    all: sp.all === "1",
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

const SORT_KEY: Record<PageSort, (p: PageRow) => number> = {
  visitors: (p) => p.visitors,
  change: (p) => p.visitors - p.prevVisitors,
  pageviews: (p) => p.pageviews,
};

export function pageTable(pages: PageRow[], query: PageQuery, size = PAGE_SIZE) {
  const matching = pages.filter((p) => (!query.section || p.section === query.section) && (!query.q || p.path.toLowerCase().includes(query.q)));
  const visible = query.all ? matching : matching.filter((p) => p.visitors > 0);
  const key = SORT_KEY[query.sort];
  const sorted = [...visible].sort((a, b) => key(b) - key(a) || b.visitors - a.visitors || a.path.localeCompare(b.path));
  const pageCount = Math.max(1, Math.ceil(sorted.length / size));
  const page = Math.min(query.page, pageCount);
  return {
    rows: sorted.slice((page - 1) * size, page * size),
    total: sorted.length,
    hidden: matching.length - visible.length,
    page,
    pageCount,
    from: sorted.length === 0 ? 0 : (page - 1) * size + 1,
  };
}

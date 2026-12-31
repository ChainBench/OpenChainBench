import { z } from "zod";
import { addDays, DAY_MS } from "@/lib/days";
import { benchSlugSchema, type LiveBench } from "@/lib/ocb";
import { queryHogQL } from "@/lib/posthog";
import type { SectionStatus, Snapshot } from "@/lib/snapshot";
import { HOST_FILTER, PV } from "@/lib/traffic";

const MAX_SOURCE_AGE_MS = DAY_MS;

const day = z.iso.date();
const count = z.int().nonnegative();

const viewsRow = z
  .tuple([
    z.string(), day,
    count, count, count, count,
    count, count, count, count,
  ])
  .transform(([
    slug, firstViewOn,
    views7d, viewsPrev7d, views30d, viewsPrev30d,
    visitors7d, visitorsPrev7d, visitors30d, visitorsPrev30d,
  ]) => ({
    slug, firstViewOn,
    views7d, viewsPrev7d, views30d, viewsPrev30d,
    visitors7d, visitorsPrev7d, visitors30d, visitorsPrev30d,
  }));
const copiesRow = z
  .tuple([z.string(), count, count, count, count])
  .transform(([slug, copies7d, copiesPrev7d, copies30d, copiesPrev30d]) => ({
    slug, copies7d, copiesPrev7d, copies30d, copiesPrev30d,
  }));

type ViewsRow = z.infer<typeof viewsRow>;
type CopiesRow = z.infer<typeof copiesRow>;
type BenchViewsRow = Omit<ViewsRow, "firstViewOn"> & {
  firstViewOn: string | null;
};

export type BenchViews = { countedOn: string; rows: BenchViewsRow[] };
export type BenchCopies = { countedOn: string; rows: CopiesRow[] };

const NO_VIEWS = {
  firstViewOn: null,
  views7d: 0, viewsPrev7d: 0, views30d: 0, viewsPrev30d: 0,
  visitors7d: 0, visitorsPrev7d: 0, visitors30d: 0, visitorsPrev30d: 0,
} as const;
const NO_COPIES = {
  copies7d: 0, copiesPrev7d: 0, copies30d: 0, copiesPrev30d: 0,
} as const;

const source = z.strictObject({
  state: z.enum(["ok", "unavailable"]),
  at: z.iso.datetime().nullable(),
});
const countedSource = source.extend({ countedOn: day.nullable() });
const figure = count.nullable();
const benchAudienceSchema = z.strictObject({
  generatedAt: z.iso.datetime(),
  sources: z.strictObject({
    liveBenches: source,
    views: countedSource,
    copies: countedSource,
  }),
  benches: z.array(z.strictObject({
    slug: benchSlugSchema,
    publishedOn: day.nullable(),
    firstViewOn: day.nullable(),
    onlineSince: day.nullable(),
    views7d: figure,
    viewsPrev7d: figure,
    views30d: figure,
    viewsPrev30d: figure,
    visitors7d: figure,
    visitorsPrev7d: figure,
    visitors30d: figure,
    visitorsPrev30d: figure,
    copies7d: figure,
    copiesPrev7d: figure,
    copies30d: figure,
    copiesPrev30d: figure,
  })).nullable(),
});
export type BenchAudience = z.infer<typeof benchAudienceSchema>;

function between(countedOn: string, oldest: number, newest: number): string {
  const from = addDays(countedOn, -oldest);
  const to = addDays(countedOn, -newest);
  return `toDate(timestamp) >= toDate('${from}') ` +
    `AND toDate(timestamp) <= toDate('${to}')`;
}

const periods = (countedOn: string) => ({
  last7: between(countedOn, 7, 1),
  prev7: between(countedOn, 14, 8),
  last30: between(countedOn, 30, 1),
  prev30: between(countedOn, 60, 31),
  all: between(countedOn, 60, 1),
});

const quoted = (slugs: string[]) =>
  slugs.map((slug) => `'${slug}'`).join(", ");

function viewsQuery(slugs: string[], countedOn: string): string {
  const { last7, prev7, last30, prev30 } = periods(countedOn);
  const visit =
    "tuple(distinct_id, properties.$session_id, properties.$pathname)";
  return `
    SELECT splitByChar('/', ifNull(properties.$pathname, ''))[3] AS slug,
           toString(min(toDate(timestamp))) AS first_view_on,
           uniqIf(${visit}, ${last7}) AS views_7d,
           uniqIf(${visit}, ${prev7}) AS views_prev_7d,
           uniqIf(${visit}, ${last30}) AS views_30d,
           uniqIf(${visit}, ${prev30}) AS views_prev_30d,
           uniqIf(distinct_id, ${last7}) AS visitors_7d,
           uniqIf(distinct_id, ${prev7}) AS visitors_prev_7d,
           uniqIf(distinct_id, ${last30}) AS visitors_30d,
           uniqIf(distinct_id, ${prev30}) AS visitors_prev_30d
    FROM events
    WHERE ${PV()} AND properties.$pathname LIKE '/benchmarks/%'
      AND slug IN (${quoted(slugs)})
    GROUP BY slug LIMIT ${slugs.length}`;
}

function copiesQuery(slugs: string[], countedOn: string): string {
  const { last7, prev7, last30, prev30, all } = periods(countedOn);
  return `
    SELECT properties.bench AS slug,
           countIf(${last7}) AS copies_7d,
           countIf(${prev7}) AS copies_prev_7d,
           countIf(${last30}) AS copies_30d,
           countIf(${prev30}) AS copies_prev_30d
    FROM events
    WHERE event = 'copy' AND ${HOST_FILTER} AND ${all}
      AND slug IN (${quoted(slugs)})
    GROUP BY slug LIMIT ${slugs.length}`;
}

function slugsOf(live: LiveBench[] | null): string[] {
  if (!live) throw new Error("the live bench list was never loaded");
  return live.map((bench) => bench.slug);
}

const bySlug = <T extends { slug: string }>(rows: T[] | undefined) =>
  new Map(rows?.map((row) => [row.slug, row]));

function rowPerBench<Row extends { slug: string }, Empty extends object>(
  slugs: string[],
  answered: Row[],
  empty: Empty,
) {
  const rows = bySlug(answered);
  if (!slugs.some((slug) => rows.has(slug))) {
    throw new Error("PostHog answered without any live bench");
  }
  return slugs.map((slug) => rows.get(slug) ?? { slug, ...empty });
}

export async function loadBenchViews(
  live: LiveBench[] | null,
  countedOn: string,
): Promise<BenchViews> {
  const slugs = slugsOf(live);
  const answer = await queryHogQL("benchViews", viewsQuery(slugs, countedOn));
  const answered = z.array(viewsRow).parse(answer);
  return { countedOn, rows: rowPerBench(slugs, answered, NO_VIEWS) };
}

export async function loadBenchCopies(
  live: LiveBench[] | null,
  countedOn: string,
): Promise<BenchCopies> {
  const slugs = slugsOf(live);
  const answer = await queryHogQL("benchCopies", copiesQuery(slugs, countedOn));
  const answered = z.array(copiesRow).parse(answer);
  return { countedOn, rows: rowPerBench(slugs, answered, NO_COPIES) };
}

export type AudienceData = Pick<
  Snapshot,
  "liveBenches" | "benchViews" | "benchCopies" | "status"
>;

function isFresh(status: SectionStatus | undefined, now: number): boolean {
  if (!status?.at || status.error !== null) return false;
  return now - Date.parse(status.at) <= MAX_SOURCE_AGE_MS;
}

function onlineSince(
  publishedOn: string | null,
  firstViewOn: string | null,
): string | null {
  if (firstViewOn === null) return null;
  return publishedOn !== null && publishedOn > firstViewOn
    ? publishedOn
    : firstViewOn;
}

function benchFigures(
  { slug, publishedOn }: LiveBench,
  views: BenchViewsRow | undefined,
  copies: CopiesRow | undefined,
) {
  const firstViewOn = views?.firstViewOn ?? null;
  return {
    slug,
    publishedOn,
    firstViewOn,
    onlineSince: onlineSince(publishedOn, firstViewOn),
    views7d: views?.views7d ?? null,
    viewsPrev7d: views?.viewsPrev7d ?? null,
    views30d: views?.views30d ?? null,
    viewsPrev30d: views?.viewsPrev30d ?? null,
    visitors7d: views?.visitors7d ?? null,
    visitorsPrev7d: views?.visitorsPrev7d ?? null,
    visitors30d: views?.visitors30d ?? null,
    visitorsPrev30d: views?.visitorsPrev30d ?? null,
    copies7d: copies?.copies7d ?? null,
    copiesPrev7d: copies?.copiesPrev7d ?? null,
    copies30d: copies?.copies30d ?? null,
    copiesPrev30d: copies?.copiesPrev30d ?? null,
  };
}
type BenchFigures = ReturnType<typeof benchFigures>;

function withoutPartialPeriods(
  bench: BenchFigures,
  viewsOn: string | undefined,
  copiesOn: string | undefined,
): BenchFigures {
  const covers = (countedOn: string | undefined, days: number) =>
    countedOn !== undefined &&
    bench.onlineSince !== null &&
    bench.onlineSince < addDays(countedOn, -2 * days);
  return {
    ...bench,
    ...(!covers(viewsOn, 7) && { viewsPrev7d: null, visitorsPrev7d: null }),
    ...(!covers(viewsOn, 30) && { viewsPrev30d: null, visitorsPrev30d: null }),
    ...(!covers(copiesOn, 7) && { copiesPrev7d: null }),
    ...(!covers(copiesOn, 30) && { copiesPrev30d: null }),
  };
}

export function benchAudience(data: AudienceData, now: number): BenchAudience {
  const { status } = data;
  const liveOk = isFresh(status.liveBenches, now);
  const viewsOk =
    isFresh(status.benchViews, now) && isFresh(status["traffic.kiosks"], now);
  const copiesOk = isFresh(status.benchCopies, now);
  const views = viewsOk ? data.benchViews : null;
  const copies = copiesOk ? data.benchCopies : null;
  const viewsOf = bySlug(views?.rows);
  const copiesOf = bySlug(copies?.rows);
  const sourceOf = (ok: boolean, name: string) => ({
    state: ok ? "ok" : "unavailable",
    at: status[name]?.at ?? null,
  });
  return benchAudienceSchema.parse({
    generatedAt: new Date(now).toISOString(),
    sources: {
      liveBenches: sourceOf(liveOk, "liveBenches"),
      views: {
        ...sourceOf(viewsOk, "benchViews"),
        countedOn: views?.countedOn ?? null,
      },
      copies: {
        ...sourceOf(copiesOk, "benchCopies"),
        countedOn: copies?.countedOn ?? null,
      },
    },
    benches: liveOk && data.liveBenches
      ? data.liveBenches.map((bench) =>
        withoutPartialPeriods(
          benchFigures(
            bench,
            viewsOf.get(bench.slug),
            copiesOf.get(bench.slug),
          ),
          views?.countedOn,
          copies?.countedOn,
        ))
      : null,
  });
}

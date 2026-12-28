import { afterAll, expect, mock, test } from "bun:test";
import { buildProviderColors } from "@/lib/series-colors";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import { decodePng, type Pixels } from "@/test/png";
import type { Benchmark, LedgerColumn } from "@/types/benchmark";

const LONG_TITLE =
  "Perp DEX liquidation rate: 30 days of liquidated notional over 30 days of traded notional, live";
const DARK = { paper: "#0a0b0d", ink: "#f8fafc" };
const FOOTER_TOP = 566;
const CONTENT_LEFT = 56;
const CONTENT_WIDTH = 1088;
const RENDER_TIMEOUT_MS = 20_000;

let board = perpFeesBoard({
  results: [perpFeesRow("lighter", "dex", 1), perpFeesRow("hyperliquid", "dex", 5)],
});

const actualData = { ...(await import("@/data/benchmarks")) };
mock.module("@/data/benchmarks", () => ({
  ...actualData,
  getBenchmark: async () => board,
}));
afterAll(() => mock.restore());

const { GET } = await import("./route");

let clients = 0;

async function card(
  theme: "light" | "dark",
  template = "leaderboard",
  selection: Record<string, string> = {},
): Promise<Buffer> {
  const query = new URLSearchParams({ template, theme, ...selection });
  clients += 1;
  const res = await GET(
    new Request(`http://localhost/share-card?${query}`, {
      headers: { "x-vercel-forwarded-for": `client-${clients}` },
    }),
    { params: Promise.resolve({ slug: "perp-fees" }) },
  );
  expect(res.status).toBe(200);
  return Buffer.from(await res.arrayBuffer());
}

async function darkCard(
  template: string,
  over: Partial<Benchmark>,
  selection?: Record<string, string>,
): Promise<Pixels> {
  board = perpFeesBoard(over);
  return decodePng(await card("dark", template, selection));
}

function rows(count: number, p50: number) {
  return Array.from({ length: count }, (_, i) =>
    perpFeesRow(`v${i + 1}`, "dex", p50 - i),
  );
}

function colors(
  image: Pixels,
  area: { left: number; right: number; top: number; bottom: number },
): string[] {
  const found: string[] = [];
  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) found.push(image.colorAt(x, y));
  }
  return found;
}

function sameArea(a: Pixels, b: Pixels, area: Parameters<typeof colors>[1]): boolean {
  return colors(a, area).join() === colors(b, area).join();
}

function brightness(color: string): number {
  return Math.max(...[1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)));
}

function colorsBetweenBars(image: Pixels, bars: number): string[] {
  const gap = 14;
  const pitch = (CONTENT_WIDTH + gap) / bars;
  const gaps = Array.from({ length: bars - 1 }, (_, i) => {
    const middle = Math.round(CONTENT_LEFT + pitch * (i + 1) - gap / 2);
    return colors(image, { left: middle, right: middle + 1, top: 170, bottom: 560 });
  });
  return [...new Set(gaps.flat())];
}

test("cards rendered at the same time keep their own theme", async () => {
  const light = await card("light");
  const dark = await card("dark");
  expect(light.equals(dark)).toBe(false);

  const [lightTogether, darkTogether] = await Promise.all([card("light"), card("dark")]);

  expect(lightTogether.equals(light)).toBe(true);
  expect(darkTogether.equals(dark)).toBe(true);
}, RENDER_TIMEOUT_MS);

test("a full leaderboard with a long title stays above the footer", async () => {
  const footer = { left: 0, right: 600, top: FOOTER_TOP, bottom: 630 };
  const short = await darkCard("leaderboard", { title: LONG_TITLE, results: rows(1, 50) });
  const full = await darkCard("leaderboard", { title: LONG_TITLE, results: rows(12, 50) });

  expect(new Set(colors(short, footer)).has(DARK.ink)).toBe(true);
  expect(sameArea(full, short, footer)).toBe(true);
}, RENDER_TIMEOUT_MS);

test.each(["ranking", "snapshot"])("a long title stays above the %s subtitle", async (template) => {
  const withText = (word: string) =>
    darkCard(template, {
      title: LONG_TITLE,
      metric: word,
      subtitle: Array(40).fill(word).join(" "),
      results: rows(4, 50),
    });
  const one = await withText("nnnnnnnn");
  const other = await withText("uuuuuuuu");
  const line = (y: number, left = 0, right = 1200) => ({ left, right, top: y, bottom: y + 1 });

  const subtitleLines = Array.from({ length: 630 }, (_, y) => y).filter(
    (y) => !sameArea(one, other, line(y)),
  );
  expect(subtitleLines.length).toBeGreaterThan(5);
  const covered = subtitleLines.filter(
    (y) =>
      colors(one, line(y)).includes(DARK.ink) ||
      colors(one, line(y, 1060, 1144)).some((color) => color !== DARK.paper),
  );
  expect(covered).toEqual([]);
}, RENDER_TIMEOUT_MS);

test("values and p99 captions of twelve bars stay in their column", async () => {
  const results = rows(12, 6854.68).map((r) => ({ ...r, ms: { ...r.ms, p99: 8751.32 } }));
  const image = await darkCard("ranking", { unit: "usd", results });

  expect(colorsBetweenBars(image, results.length)).toEqual([DARK.paper]);
}, RENDER_TIMEOUT_MS);

test("a p99 caption too long for one line of its column takes two", async () => {
  const withP99 = (p99: number) =>
    darkCard("ranking", {
      unit: "bp",
      ledgerColumns: [
        { label: "Cost $100k", slot: "p50" },
        { label: "p99 $100k", slot: "p99" },
      ],
      results: rows(12, 50).map((r) => ({ ...r, ms: { ...r.ms, p99 } })),
    });
  const image = await withP99(3.62);
  const other = await withP99(4.71);

  const underNames = { left: 0, right: 1200, top: 440, bottom: 560 };
  expect(sameArea(image, other, underNames)).toBe(false);
  const nameLabelAndValue = { ...underNames, top: 410 };
  expect(textLines(image, nameLabelAndValue)).toBe(3);
  expect(colorsBetweenBars(image, 12)).toEqual([DARK.paper]);
}, RENDER_TIMEOUT_MS);

const USD_REVENUE: LedgerColumn = { label: "Revenue", slot: "p50" };
const WHOLE = { left: 0, right: 1200, top: 0, bottom: 630 };

function changedRows(a: Pixels, b: Pixels): number[] {
  return Array.from({ length: 630 }, (_, y) => y).filter(
    (y) => !sameArea(a, b, { left: 0, right: 1200, top: y, bottom: y + 1 }),
  );
}

test("a p99 label too long for one line of its column leaves its value readable", async () => {
  const withP99 = (p99: number) =>
    darkCard("ranking", {
      unit: "count",
      ledgerColumns: [
        { label: "Free allowance", slot: "p50" },
        { label: "Most generous workload", slot: "p99" },
      ],
      results: rows(12, 50).map((r) => ({ ...r, ms: { ...r.ms, p99 } })),
    });
  const image = await withP99(362);
  const valueRows = changedRows(image, await withP99(471));

  expect(valueRows.length).toBeGreaterThanOrEqual(7);
  expect(colorsBetweenBars(image, 12)).toEqual([DARK.paper]);
}, RENDER_TIMEOUT_MS);

test.each([
  ["one line", 12, "p99"],
  ["two lines", 12, "p99 $100k"],
  ["three lines", 12, "Most generous workload"],
  ["one line, wide bars", 3, "p99"],
])("the tallest value stays clear of the subtitle: caption on %s", async (_, count, label) => {
  const withText = (metric: string, tallest: number) =>
    darkCard("ranking", {
      metric,
      unit: "bp",
      ledgerColumns: [
        { label: "p50", slot: "p50" },
        { label, slot: "p99" },
      ],
      results: rows(count, 50).map((r, i) => ({
        ...r,
        ms: { ...r.ms, p50: i === 0 ? tallest : r.ms.p50, p99: 3.62 },
      })),
    });
  const image = await withText("nnnnnnnn", 88.8);
  const subtitle = changedRows(image, await withText("uuuuuuuu", 88.8));
  const value = changedRows(image, await withText("nnnnnnnn", 88.9));

  expect(value[0] - subtitle[subtitle.length - 1]).toBeGreaterThanOrEqual(8);
}, RENDER_TIMEOUT_MS);

test.each([
  ["Validation Cloud", 12, { top: 415, bottom: 442 }, 1149],
  ["Kraken proof of reserves", 6, { top: 436, bottom: 462 }, 1142],
])("%s fits a ranking of %i bars", async (name, count, nameRow, clippingEdge) => {
  const results = rows(count, 50).map((r) => ({ ...r, ms: { ...r.ms, p99: 80 } }));
  results[0] = { ...results[0], name };
  const image = await darkCard("ranking", { results });

  const written = colors(image, { ...nameRow, left: 1070, right: clippingEdge });
  const atEdge = colors(image, { ...nameRow, left: clippingEdge, right: clippingEdge + 6 });
  expect(Math.max(...written.map(brightness))).toBeGreaterThan(150);
  expect(new Set(atEdge)).toEqual(new Set([DARK.paper]));
}, RENDER_TIMEOUT_MS);

test("a bench with one figure per product prints no p99", async () => {
  const single = { unit: "ms" as const, results: rows(2, 50) };
  const unnamed = await darkCard("ranking", single);
  const withoutP99 = await darkCard("ranking", { ...single, ledgerColumns: [USD_REVENUE] });

  expect(sameArea(unnamed, withoutP99, WHOLE)).toBe(true);
}, RENDER_TIMEOUT_MS);

function brightPixels(image: Pixels): number {
  return colors(image, WHOLE).filter((color) => brightness(color) > 100).length;
}

test.each(["ranking", "leaderboard", "headline", "compare"])(
  "the %s card says p50 only where the bench's headline figure is one",
  async (template) => {
    const withHeadline = (over: Partial<Benchmark>) =>
      darkCard(template, {
        metric: "x",
        results: rows(2, 50).map((r) => ({ ...r, ms: { ...r.ms, p99: 80 } })),
        ...over,
      });
    const named = (label: string) =>
      withHeadline({
        ledgerColumns: [
          { label, slot: "p50" },
          { label: "p99", slot: "p99" },
        ],
      });
    const percentile = await named("Warm price p50");
    const revenue = await named("Revenue");

    expect(brightPixels(percentile)).toBeGreaterThan(brightPixels(revenue));
    expect(sameArea(await named("Median gap"), percentile, WHOLE)).toBe(true);
    expect(sameArea(await withHeadline({ valueKind: "median" }), percentile, WHOLE)).toBe(true);
    expect(sameArea(await withHeadline({ unit: "bps" }), revenue, WHOLE)).toBe(true);
  },
  RENDER_TIMEOUT_MS,
);

test.each(["v1", "v2"])(
  "the headline card of %s names the best of the field by the bench's direction",
  async (provider) => {
    const tied = [perpFeesRow("v1", "dex", 50), perpFeesRow("v2", "dex", 50)];
    const withDirection = (higherIsBetter: boolean) =>
      darkCard("headline", { higherIsBetter, results: tied }, { provider });
    const max = await withDirection(true);
    const min = await withDirection(false);

    const line = changedRows(max, min);
    const area = { left: 0, right: 1200, top: line[0], bottom: line[line.length - 1] + 1 };
    const textWidth = (image: Pixels) => {
      const inked = Array.from({ length: 1200 }, (_, x) => x).filter((x) =>
        colors(image, { ...area, left: x, right: x + 1 }).some((color) => color !== DARK.paper),
      );
      return inked[inked.length - 1] - inked[0];
    };
    expect(textWidth(max)).toBeGreaterThan(textWidth(min));
  },
  RENDER_TIMEOUT_MS,
);

test("all-negative bars stay under the title, smallest loss shortest", async () => {
  const withValues = (p50s: number[]) =>
    darkCard("ranking", {
      higherIsBetter: true,
      results: p50s.map((p50, i) => perpFeesRow(`v${i + 1}`, "dex", p50)),
    });
  const losses = await withValues([-10, -20, -40]);
  const gains = await withValues([40, 20, 10]);

  const barTop = (image: Pixels, bar: number) => {
    const x = Math.round(CONTENT_LEFT + ((CONTENT_WIDTH + 22) / 3) * bar + 10);
    return Array.from({ length: 400 }, (_, y) => y + 190).find(
      (y) => image.colorAt(x, y) !== DARK.paper,
    );
  };
  expect([0, 1, 2].map((bar) => barTop(losses, bar))).toEqual(
    [2, 1, 0].map((bar) => barTop(gains, bar)),
  );
}, RENDER_TIMEOUT_MS);

test.each(["Phantom", "GOOGLx"])("%s leaves its logo whole", async (name) => {
  const results = rows(12, 50).map((r) => ({
    ...r,
    name,
    ms: { ...r.ms, p99: 80 },
  }));
  const image = await darkCard("ranking", { results });

  const inked = (x: number) =>
    colors(image, { left: x, right: x + 1, top: 415, bottom: 442 }).some((c) => c !== DARK.paper);
  let logoLeft = CONTENT_LEFT;
  while (!inked(logoLeft)) logoLeft++;
  let logoRight = logoLeft;
  while (inked(logoRight)) logoRight++;
  expect(logoRight - logoLeft).toBeGreaterThanOrEqual(17);
}, RENDER_TIMEOUT_MS);

test.each(["ranking", "headline", "compare"])(
  "the %s card captions the p99 slot the way the bench's table does",
  async (template) => {
    const withColumn = (column: LedgerColumn | null, p99 = 37) =>
      darkCard(template, {
        unit: "usd",
        ledgerColumns: [{ label: "Revenue", slot: "p50" }, ...(column ? [column] : [])],
        results: rows(2, 50).map((r) => ({ ...r, ms: { ...r.ms, p99 } })),
      });
    const whole = { left: 0, right: 1200, top: 0, bottom: 630 };
    const perUser = await withColumn({ label: "$ / user", slot: "p99" });
    const percentile = await withColumn({ label: "p99", slot: "p99" });
    const count = await withColumn({ label: "$ / user", slot: "p99", unit: "count" });
    const undeclared = await darkCard(template, {
      unit: "usd",
      results: rows(2, 50).map((r) => ({ ...r, ms: { ...r.ms, p99: 37 } })),
    });
    const unnamed = await withColumn(null);
    const unnamedOther = await withColumn(null, 99);

    expect(sameArea(perUser, percentile, whole)).toBe(false);
    expect(sameArea(perUser, count, whole)).toBe(false);
    expect(sameArea(undeclared, percentile, whole)).toBe(true);
    expect(sameArea(unnamed, unnamedOther, whole)).toBe(true);
  },
  RENDER_TIMEOUT_MS,
);

test.each([
  ["ranking", "a named p99 column", [{ label: "$ / user", slot: "p99" }]],
  ["headline", "a named p99 column", [{ label: "$ / user", slot: "p99" }]],
  ["compare", "a named p99 column", [{ label: "$ / user", slot: "p99" }]],
  ["compare", "no ledger columns", undefined],
] satisfies [string, string, LedgerColumn[] | undefined][])(
  "the %s card of a metric panel leaves out the main metric's p99, with %s",
  async (template, _, ledgerColumns) => {
    const withP99 = (p99: number) =>
      darkCard(
        template,
        {
          unit: "usd",
          ledgerColumns,
          metricPanels: [
            {
              id: "effective_fee",
              label: "Effective fee",
              metric: "effective_fee",
              unit: "bps",
              higherIsBetter: false,
              values: { v1: 4, v2: 5 },
            },
          ],
          results: rows(2, 50).map((r) => ({ ...r, ms: { ...r.ms, p99 } })),
        },
        { view: "effective_fee" },
      );
    const whole = { left: 0, right: 1200, top: 0, bottom: 630 };

    expect(sameArea(await withP99(37), await withP99(99), whole)).toBe(true);
  },
  RENDER_TIMEOUT_MS,
);

const ABOVE_FOOTER = { left: 0, right: 1200, top: 0, bottom: FOOTER_TOP };

function incidentRow(slug: string, p50: number) {
  return { ...perpFeesRow(slug, "dex", p50), availability: "live" as const };
}

function incidents(template: string, p50s: number[], over: Partial<Benchmark> = {}) {
  return darkCard(template, {
    unit: "count",
    zeroIsAValue: true,
    results: p50s.map((p50, i) => incidentRow(`v${i + 1}`, p50)),
    ...over,
  });
}

function textLines(image: Pixels, area: Parameters<typeof colors>[1]): number {
  const inked = (y: number) =>
    y < area.bottom &&
    colors(image, { ...area, top: y, bottom: y + 1 }).some((c) => c !== DARK.paper);
  let lines = 0;
  for (let y = area.top; y < area.bottom; y++) {
    if (inked(y) && !inked(y + 1)) lines++;
  }
  return lines;
}

test.each(["ranking", "leaderboard", "headline", "compare"])(
  "the %s card ranks a measured zero only where the bench counts zero as a value",
  async (template) => {
    const measured = [29, 71, 0];
    const unmeasured = [
      incidentRow("v1", 29),
      incidentRow("v2", 71),
      { ...incidentRow("v3", 0), availability: "unavailable" as const },
    ];
    const kept = await incidents(template, measured);
    const dropped = await incidents(template, measured, { zeroIsAValue: false });
    const silent = await incidents(template, [], { results: unmeasured });

    expect(sameArea(kept, silent, ABOVE_FOOTER)).toBe(false);
    expect(sameArea(dropped, silent, ABOVE_FOOTER)).toBe(true);
  },
  RENDER_TIMEOUT_MS,
);

test("the headline card counts the products tied with the leader", async () => {
  const tied = await incidents("headline", [5, 5, 71]);
  const alone = await incidents("headline", [5, 29, 71]);

  expect(sameArea(tied, alone, ABOVE_FOOTER)).toBe(false);
}, RENDER_TIMEOUT_MS);

test.each([
  ["a gap from zero", [0, 71], 3],
  ["a tie", [0, 0], 3],
  ["a gap from a positive value", [29, 71], 4],
] satisfies [string, number[], number][])(
  "the compare card prints a percentage only when it exists: %s",
  async (_, p50s, lines) => {
    const image = await incidents("compare", p50s);

    const betweenPanes = { left: 560, right: 640, top: 170, bottom: 540 };
    expect(textLines(image, betweenPanes)).toBe(lines);
  },
  RENDER_TIMEOUT_MS,
);

test("each pane of the compare card captions its own product", async () => {
  const withRightP99 = (p99: number) =>
    darkCard("compare", {
      results: [50, 60].map((p50, i) => {
        const row = perpFeesRow(`v${i + 1}`, "dex", p50);
        return { ...row, ms: { ...row.ms, p99: i === 0 ? 80 : p99 } };
      }),
    });
  const image = await withRightP99(90);
  const other = await withRightP99(70);

  const pane = { top: 0, bottom: 630 };
  expect(sameArea(image, other, { ...pane, left: 0, right: 600 })).toBe(true);
  expect(sameArea(image, other, { ...pane, left: 600, right: 1200 })).toBe(false);
}, RENDER_TIMEOUT_MS);

test("the snapshot card draws the line of a provider at zero", async () => {
  const results = [incidentRow("clean", 0), incidentRow("noisy", 60), incidentRow("worse", 71)];
  const series24h = { clean: [0, 0, 0], noisy: [60, 61, 60], worse: [71, 70, 71] };
  const image = await incidents("snapshot", [], {
    results,
    extras: { series24h, regions: {} },
  });

  const chart = { left: 300, right: 900, top: 200, bottom: 480 };
  const line = buildProviderColors(results).get("clean");
  expect(colors(image, chart)).toContain(line!.toLowerCase());
}, RENDER_TIMEOUT_MS);

test.each([
  ["a black mark", "lighter"],
  ["a JPEG named .png", "axiom"],
])("%s is visible on a dark card", async (_, slug) => {
  const image = await darkCard("leaderboard", { results: [perpFeesRow(slug, "dex", 5)] });
  const logo = { left: 110, right: 134, top: 170, bottom: 210 };

  expect(Math.max(...colors(image, logo).map(brightness))).toBeGreaterThan(200);
}, RENDER_TIMEOUT_MS);

test("a line crossing the snapshot's max caption leaves it readable", async () => {
  const snapshot = (values: number[]) =>
    darkCard("snapshot", {
      results: [perpFeesRow("v1", "dex", 5)],
      extras: { regions: {}, series24h: { v1: values } },
    });
  const caption = { left: 69, right: 142, top: 173, bottom: 185 };
  const clear = await snapshot([5, 5, 5, 5, 9]);
  const crossed = await snapshot([9, 9, 9, 9, 5]);

  expect(sameArea(crossed, clear, caption)).toBe(true);
}, RENDER_TIMEOUT_MS);

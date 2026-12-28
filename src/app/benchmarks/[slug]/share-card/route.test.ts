import { afterAll, expect, mock, test } from "bun:test";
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

async function card(theme: "light" | "dark", template = "leaderboard"): Promise<Buffer> {
  const res = await GET(
    new Request(`http://localhost/share-card?template=${template}&theme=${theme}`),
    { params: Promise.resolve({ slug: "perp-fees" }) },
  );
  expect(res.status).toBe(200);
  return Buffer.from(await res.arrayBuffer());
}

async function darkCard(template: string, over: Partial<Benchmark>): Promise<Pixels> {
  board = perpFeesBoard(over);
  return decodePng(await card("dark", template));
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

  const gap = 14;
  const pitch = (CONTENT_WIDTH + gap) / results.length;
  const gaps = results.slice(1).flatMap((_, i) => {
    const middle = Math.round(CONTENT_LEFT + pitch * (i + 1) - gap / 2);
    return colors(image, { left: middle, right: middle + 1, top: 170, bottom: 560 });
  });
  expect(new Set(gaps)).toEqual(new Set([DARK.paper]));
}, RENDER_TIMEOUT_MS);

test("a seven-letter name leaves its logo whole", async () => {
  const results = rows(12, 50).map((r) => ({
    ...r,
    name: "Phantom",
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
    const unnamed = await withColumn(null);
    const unnamedOther = await withColumn(null, 99);

    expect(sameArea(perUser, percentile, whole)).toBe(false);
    expect(sameArea(perUser, count, whole)).toBe(false);
    expect(sameArea(unnamed, unnamedOther, whole)).toBe(true);
  },
  RENDER_TIMEOUT_MS,
);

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

import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MiniChart } from "@/components/mini-chart";
import { toBenchmarkCardData } from "@/data/benchmarks";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const POINTS = 96;

function noisy(base: number, amplitude: number, phase: number): number[] {
  return Array.from(
    { length: POINTS },
    (_, i) => base + amplitude * (Math.sin(i / 7 + phase) + i / 1_000),
  );
}

function board(rows: [slug: string, p50: number, series: (number | null)[]][]) {
  return perpFeesBoard({
    results: rows.map(([slug, p50]) => perpFeesRow(slug, undefined, p50)),
    extras: {
      regions: {},
      series24h: Object.fromEntries(rows.map(([slug, , series]) => [slug, series])),
    },
  });
}

const latencies = board([
  ["mobula", 17.9, noisy(17.9, 1 / 3, 0)],
  ["codex", 76.8, noisy(76.8, 1 / 3, 1)],
  ["okx", 0.1, noisy(0.1, 1 / 3, 2)],
]);

const fees = board([
  ["hyperliquid", 0.00021, noisy(0.00021, 0.00008, 0)],
  ["lighter", 0.00024, noisy(0.00024, 0.00008, 1)],
]);

const singleTimeout: (number | null)[] = Array.from({ length: POINTS }, (_, i) =>
  i === POINTS - 1 ? 30_000 : null,
);
const crowded = board([
  ["fresh", 49, singleTimeout],
  ...Array.from({ length: 12 }, (_, i): [string, number, number[]] => [
    `rpc-${i}`,
    50 + i / 10,
    noisy(50 + i / 10, 1, i),
  ]),
]);

function drawnLines(chart: React.ReactElement) {
  const markup = renderToStaticMarkup(chart);
  return [...markup.matchAll(/<polyline stroke="([^"]+)"[^>]*points="([^"]+)"/g)].map(
    ([, stroke, points]) => ({ stroke, coords: points.split(/[ ,]/).map(Number) }),
  );
}

describe("bench card sparkline data", () => {
  test("ships short numbers", () => {
    const card = toBenchmarkCardData(latencies);

    const longest = Math.max(
      ...Object.values(card.extras.series24h)
        .flat()
        .map((v) => String(v).length),
    );
    expect(longest).toBeLessThanOrEqual(8);
  });

  test.each([
    ["latencies far apart", latencies],
    ["fee rates a few millionths apart", fees],
    ["a top provider with a single point among twelve", crowded],
  ])("draws the full-precision sparkline within 0.1 unit: %s", (_, bench) => {
    const card = drawnLines(<MiniChart benchmark={toBenchmarkCardData(bench)} />);
    const full = drawnLines(<MiniChart benchmark={bench} />);

    expect(card.map((l) => l.stroke)).toEqual(full.map((l) => l.stroke));
    card.forEach((line, i) => {
      expect(line.coords).toHaveLength(full[i].coords.length);
      line.coords.forEach((c, j) => {
        expect(Math.abs(c - full[i].coords[j])).toBeLessThanOrEqual(0.1 + 1e-9);
      });
    });
  });
});

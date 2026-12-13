import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MiniChart } from "@/components/mini-chart";
import { toBenchmarkCardData } from "@/data/benchmarks";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const POINTS = 96;

function noisy(base: number, phase: number): number[] {
  return Array.from(
    { length: POINTS },
    (_, i) => base + Math.sin(i / 7 + phase) / 3 + i / 1_000 / 3,
  );
}

const bench = perpFeesBoard({
  results: [
    perpFeesRow("mobula", undefined, 17.9),
    perpFeesRow("codex", undefined, 76.8),
    perpFeesRow("okx", undefined, 0.1),
  ],
  extras: {
    regions: {},
    series24h: {
      mobula: noisy(17.9, 0),
      codex: noisy(76.8, 1),
      okx: noisy(0.1, 2),
    },
  },
});

describe("bench card sparkline data", () => {
  test("ships short numbers", () => {
    const card = toBenchmarkCardData(bench);

    const longest = Math.max(
      ...Object.values(card.extras.series24h)
        .flat()
        .map((v) => String(v).length),
    );
    expect(longest).toBeLessThanOrEqual(8);
  });

  test("draws the same sparkline as the full-precision series", () => {
    const card = toBenchmarkCardData(bench);

    expect(renderToStaticMarkup(<MiniChart benchmark={card} />)).toBe(
      renderToStaticMarkup(<MiniChart benchmark={bench} />),
    );
  });
});

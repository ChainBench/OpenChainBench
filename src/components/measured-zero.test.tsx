import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CompareBenchCard, type CompareBench } from "./compare-bench-card";
import { RankedBarChart } from "./ranked-bar-chart";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const panel = (p50: number, measured: boolean) => ({ rank: 1, p50, p99: p50, measured });

function card(measured: boolean): string {
  const bench: CompareBench = {
    ...perpFeesBoard({ unit: "usd" }),
    higherIsBetter: false,
    aResult: panel(0, measured),
    bResult: panel(0.5, true),
    aggregateWinner: "a",
    chainBreakdown: [],
    regionBreakdown: [],
    chainRegionMatrix: [],
    panelScopes: [],
  };
  return renderToStaticMarkup(<CompareBenchCard bench={bench} aName="Nano" bName="Solana" />);
}

test("a compare card shows a measured zero as the leader", () => {
  expect(card(true)).toContain("Leads");
  expect(card(true)).not.toContain("No data in window");
  expect(card(false)).toContain("No data in window");
});

test("the ranked bars list a zero only where the bench takes it as a value", () => {
  const results = [
    perpFeesRow("stellar", undefined, 0.001),
    { ...perpFeesRow("nano", undefined, 0), availability: "live" as const },
  ];
  const bars = (zeroIsAValue: boolean) =>
    renderToStaticMarkup(<RankedBarChart benchmark={perpFeesBoard({ results, zeroIsAValue })} />);

  expect(bars(true).indexOf("nano")).toBeLessThan(bars(true).indexOf("stellar"));
  expect(bars(true)).toContain("nano");
  expect(bars(false)).not.toContain("nano");
});

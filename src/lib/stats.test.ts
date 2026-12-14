import { describe, expect, test } from "bun:test";
import { computeFieldStats } from "./stats";
import type { ProviderResult } from "@/types/benchmark";

function row(slug: string, p50: number, availability: ProviderResult["availability"] = "live"): ProviderResult {
  return {
    slug,
    name: slug,
    ms: { p50, p90: p50, p99: p50, mean: p50 },
    successRate: 100,
    availability,
  } as ProviderResult;
}

describe("computeFieldStats", () => {
  test("ignores unavailable rows", () => {
    const s = computeFieldStats([row("a", 5), row("b", 9), row("dead", 0, "unavailable")]);
    expect(s.fieldMin).toBe(5);
    expect(s.fieldMax).toBe(9);
  });

  test("keeps all-zero rows when the bench says zero is an answer", () => {
    // A cost bench: several RPC providers genuinely serve a ten-million
    // request month for nothing. Pruning them let the page name a paid
    // provider as the cheapest option.
    const s = computeFieldStats(
      [row("drpc", 0), row("onfinality", 0), row("blockpi", 29.5)],
      true,
    );
    expect(s.fieldMin).toBe(0);
    expect(s.fieldMax).toBe(29.5);
    // ...and an unavailable row is still dropped, zero or not.
    const t = computeFieldStats(
      [row("drpc", 0), row("gone", 0, "unavailable"), row("blockpi", 29.5)],
      true,
    );
    expect(t.fieldMax).toBe(29.5);
  });

  test("leaves unranked rows out of the field, like the ledger", () => {
    const gains = { ...row("gains", 40), unrankedLabel: "Oracle priced" };
    const s = computeFieldStats([row("lighter", 2), row("dydx", 6), gains]);
    expect(s.fieldMax).toBe(6);
    const allUnranked = computeFieldStats([gains]);
    expect(allUnranked.fieldMax).toBe(40);
    const rankedDown = row("dydx", 6, "unavailable");
    expect(computeFieldStats([rankedDown, gains]).fieldMax).toBe(40);
  });

  test("ignores live rows with no headline value (all-zero), like the ledger", () => {
    // A token-less venue on a valuation bench: promoted to live by its
    // panel data, but no P/F to rank. Best must not read 0.
    const s = computeFieldStats([row("gains", 1.6), row("gmx", 3.4), row("ostium", 0)]);
    expect(s.fieldMin).toBe(1.6);
    expect(s.fieldMedian).toBe(3.4);
    expect(s.fieldMax).toBe(3.4);
  });

  test("keeps negative rows on signed benches", () => {
    const s = computeFieldStats([row("okx", -3), row("bybit", 2)]);
    expect(s.fieldMin).toBe(-3);
    expect(s.fieldMax).toBe(2);
  });

  test("empty field yields zeros", () => {
    const s = computeFieldStats([row("x", 0)]);
    expect(s).toEqual({ fieldMin: 0, fieldMedian: 0, fieldMax: 0, tailFrom: 0, tailTo: 0, tailSpread: 0, fieldCount: 0 });
  });

  test("spreads an all-negative board by magnitude", () => {
    const s = computeFieldStats([row("nova", -32.5), row("papertrade", -46.15), row("aster-flat", -68.74)]);
    expect(s.tailSpread).toBeCloseTo(2.115, 3);
    expect([s.tailFrom, s.tailTo]).toEqual([-32.5, -68.74]);
  });

  test("gives no spread when the field crosses zero", () => {
    expect(computeFieldStats([row("okx", -3), row("bybit", 2)]).tailSpread).toBe(0);
    expect(computeFieldStats([row("flat", 0), row("loss", -4)], true).tailSpread).toBe(0);
  });
});

import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RateComparisonCard } from "./fee-compare-client";

type Result = ComponentProps<typeof RateComparisonCard>["result"];

const listed = (takerBps: number) => ({
  status: "listed" as const,
  symbol: "BTC",
  takerBps,
  makerBps: 1,
  live: true,
  source: "venue API",
});

const result: Result = {
  market: "BTC",
  venueA: { slug: "hyperliquid", name: "Hyperliquid", market: listed(4.5) },
  venueB: { slug: "dydx", name: "dYdX v4", market: listed(5) },
  simulated: {
    notional: 10_000,
    side: "buy",
    aFees: 4.5,
    bFees: 5,
    aExecution: { status: "filled", slippageBps: 0.6, slippageUsd: 0.6 },
    bExecution: { status: "filled", slippageBps: 1.2, slippageUsd: 1.2 },
    includesSlippage: true,
    saved: 1.1,
    cheaperSlug: "hyperliquid",
  },
};

const text = (r: Result) =>
  renderToStaticMarkup(<RateComparisonCard result={r} onRetry={() => {}} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("RateComparisonCard", () => {
  test("leads each venue's trade cost in bps, dollars below", () => {
    const shown = text(result);
    expect(shown).toContain("5.10 bps $5.10 Fee 4.50 bps ($4.50)");
    expect(shown).toContain("6.20 bps $6.20 Fee 5.00 bps ($5.00)");
    expect(shown).toContain("Slippage 0.60 bps ($0.60)");
  });

  test("states the saving in bps first", () => {
    expect(text(result)).toContain("cheaper by 1.10 bps ($1.10) on a");
  });

  test("a venue without slippage leaves the other's total whole", () => {
    const shown = text({
      market: "BTC",
      venueA: result.venueA,
      venueB: { slug: "gmx-v2", name: "GMX", market: listed(5) },
      simulated: {
        notional: 10_000,
        side: "buy",
        aFees: 4.5,
        bFees: 5,
        aExecution: { status: "filled", slippageBps: 0.6, slippageUsd: 0.6 },
        bExecution: { status: "unavailable", reason: "not_measured" },
        includesSlippage: false,
        saved: 0.1,
        cheaperSlug: "hyperliquid",
      },
    });
    expect(shown).toContain("5.10 bps $5.10 Fee 4.50 bps ($4.50)");
    expect(shown).toContain("Slippage 0.60 bps ($0.60)");
    expect(shown).toContain("5.00 bps $5.00 Fee 5.00 bps ($5.00)");
    expect(shown).toContain("No verdict: slippage could not be priced");
  });

  const thinHyperliquid = (cheaperSlug: string | null): Result => ({
    ...result,
    simulated: {
      notional: 10_000,
      side: "buy",
      aFees: 4.5,
      bFees: 5,
      aExecution: {
        status: "too_thin",
        fillableUsd: 4004,
        slippageBps: 10,
        slippageUsd: 10,
      },
      bExecution: { status: "filled", slippageBps: 1, slippageUsd: 1 },
      includesSlippage: false,
      saved: cheaperSlug === null ? 0 : 8.5,
      cheaperSlug,
    },
  });

  test("a thin book shows its cost as a minimum", () => {
    const shown = text(thinHyperliquid("dydx"));
    expect(shown).toContain("≥ 14.50 bps ≥ $14.50");
    expect(shown).toContain("Slippage ≥ 10.00 bps ($10.00)");
    expect(shown).toContain("Visible book fills only $4,004 of this order");
    expect(shown).toContain("dYdX v4 is cheaper by at least 8.50 bps");
  });

  test("a thin book that may be cheaper leaves the verdict open", () => {
    expect(text(thinHyperliquid(null))).toContain(
      "which is cheaper for a $10,000 BTC long: Hyperliquid cannot fill it",
    );
  });
});

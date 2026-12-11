import { afterEach, describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FeeCompareClient,
  fetchComparison,
  RateComparisonCard,
  Results,
} from "./fee-compare-client";

type Result = ComponentProps<typeof RateComparisonCard>["result"];

const listed = (takerBps: number) => ({
  status: "listed" as const,
  symbol: "BTC",
  takerBps,
  makerBps: 1,
  live: true,
  source: "venue API",
});

const bothFilled: NonNullable<Result["simulated"]> = {
  notional: 10_000,
  side: "buy",
  aFees: 4.5,
  bFees: 5,
  aExecution: { status: "filled", slippageBps: 0.6, slippageUsd: 0.6 },
  bExecution: { status: "filled", slippageBps: 1.2, slippageUsd: 1.2 },
  includesSlippage: true,
  saved: 1.1,
  cheaperSlug: "hyperliquid",
};

const result: Result = {
  market: "BTC",
  venueA: { slug: "hyperliquid", name: "Hyperliquid", market: listed(4.5) },
  venueB: { slug: "dydx", name: "dYdX v4", market: listed(5) },
  simulated: bothFilled,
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
        bExecution: { status: "unavailable", reason: "impact_unreachable" },
        includesSlippage: false,
        saved: 0,
        cheaperSlug: null,
      },
    });
    expect(shown).toContain("5.10 bps $5.10 Fee 4.50 bps ($4.50)");
    expect(shown).toContain("Slippage 0.60 bps ($0.60)");
    expect(shown).toContain("5.00 bps $5.00 Fee 5.00 bps ($5.00)");
    expect(shown).toContain("No verdict: slippage could not be priced");
    expect(shown).toContain("GMX: Price impact did not load");
    expect(shown).not.toContain("Cheaper");
  });

  test("a negative price impact reads as a price improvement", () => {
    const shown = text({
      ...result,
      venueB: { slug: "gmx-v2", name: "GMX", market: listed(5) },
      simulated: {
        ...bothFilled,
        bExecution: {
          status: "filled",
          slippageBps: -0.47,
          slippageUsd: -0.47,
        },
        saved: 0.43,
        cheaperSlug: "gmx-v2",
      },
    });
    expect(shown).toContain("4.53 bps $4.53 Fee 5.00 bps ($5.00)");
    expect(shown).toContain("Price improvement 0.47 bps ($0.47)");
  });

  const thin = { status: "too_thin" as const, fillableUsd: 4004 };
  const withBooks = (
    bExecution: NonNullable<Result["simulated"]>["bExecution"],
  ): Result => ({
    ...result,
    simulated: {
      notional: 10_000,
      side: "buy",
      aFees: 4.5,
      bFees: 5,
      aExecution: thin,
      bExecution,
      includesSlippage: false,
      saved: 0,
      cheaperSlug: null,
    },
  });

  test("a thin book shows what it fills, no cost", () => {
    const shown = text(
      withBooks({ status: "filled", slippageBps: 1, slippageUsd: 1 }),
    );
    expect(shown).toContain(
      "Book too thin Fee 4.50 bps ($4.50) Visible book fills only $4,004",
    );
    expect(shown).toContain(
      "Only dYdX v4 can fill a $10,000 BTC long from its visible book: " +
        "Hyperliquid holds $4,004.",
    );
  });

  test("two thin books name no venue", () => {
    expect(text(withBooks({ ...thin, fillableUsd: 900 }))).toContain(
      "Neither visible book can fill a $10,000 BTC long: " +
        "Hyperliquid holds $4,004, dYdX v4 holds $900.",
    );
  });
});

describe("Results", () => {
  test("links the API response of the comparison shown", () => {
    const markup = renderToStaticMarkup(
      <Results
        result={{
          market: "ETH",
          venueA: { slug: "dydx", name: "dYdX v4", market: listed(5) },
          venueB: { slug: "paradex", name: "Paradex", market: listed(2) },
          simulated: { ...bothFilled, notional: 250_000, side: "sell" },
        }}
        onRetry={() => {}}
      />,
    );
    expect(markup).toContain(
      'href="/api/fee-compare?venueA=dydx&amp;venueB=paradex&amp;market=ETH' +
        '&amp;notional=250000&amp;side=sell"',
    );
  });
});

describe("FeeCompareClient", () => {
  test("shows the trading cost card before any comparison", () => {
    const shown = renderToStaticMarkup(
      <FeeCompareClient initialVenueB="entropy" />,
    )
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
    expect(shown).toContain("Trading cost");
    expect(shown).toContain("Hyperliquid – bps $– Fee – Slippage –");
    expect(shown).toContain("EntropyIO – bps $– Fee – Slippage –");
    expect(shown).toContain("Press Compare to price this order");
  });

  test("reads the comparison state in a status region", () => {
    const markup = renderToStaticMarkup(<FeeCompareClient />);
    expect(markup).toMatch(/role="status"[^>]*>Press Compare to price/);
  });
});

describe("fetchComparison", () => {
  const realFetch = globalThis.fetch;
  const request = {
    venueA: "hyperliquid",
    venueB: "gains",
    market: "BTC",
    size: "10000",
    side: "sell",
  } as const;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function serve(respond: (url: string) => Promise<Response>) {
    globalThis.fetch = ((url: string) => respond(url)) as typeof fetch;
  }

  test("asks the API for both venues, the market, size and side", async () => {
    let asked = "";
    serve(async (url) => {
      asked = url;
      return Response.json({ market: "BTC" });
    });
    const outcome = await fetchComparison(request, 10_000);
    expect(asked).toBe(
      "/api/fee-compare?venueA=hyperliquid&venueB=gains&market=BTC&notional=10000&side=sell",
    );
    expect(outcome).toMatchObject({ status: "ok", result: { market: "BTC" } });
  });

  test.each([
    [429, "Too many comparisons in a minute."],
    [500, "The fee comparison could not be loaded."],
  ])("a %i answer shows its message", async (status, message) => {
    serve(async () => new Response("", { status }));
    const outcome = await fetchComparison(request, 10_000);
    expect(outcome.status === "error" && outcome.error).toStartWith(message);
  });

  test.each([
    ["the request fails", () => Promise.reject(new TypeError("offline"))],
    ["the body is not JSON", async () => new Response("<html>")],
  ])("a network error when %s", async (_, respond) => {
    serve(respond);
    const outcome = await fetchComparison(request, 10_000);
    expect(outcome.status === "error" && outcome.error).toStartWith(
      "Network error",
    );
  });
});

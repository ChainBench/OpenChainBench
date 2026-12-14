import { describe, expect, test } from "bun:test";
import { panelSeriesCacheKey, seriesUrl, seriesViewQuery } from "@/components/time-series-chart/scales";

const params = (url: string) => Object.fromEntries(new URL(url, "https://x.test").searchParams);

describe("series request for a range beyond 24h", () => {
  test("carries the market and bucket the reader picked", () => {
    const view = seriesViewQuery({ kind: "ETH", bucket: "1000x-tp010", chain: "all", tier: "public" });

    expect(params(seriesUrl("perp-high-leverage-ev", "90d", view))).toEqual({
      range: "90d",
      raw: "1",
      kind: "ETH",
      bucket: "1000x-tp010",
      tier: "public",
    });
  });

  test("a panel request carries them too", () => {
    const view = seriesViewQuery({ kind: "ETH", bucket: "1000x-tp010" });

    expect(params(seriesUrl("b", "7d", view, "head_lag"))).toMatchObject({ panel: "head_lag", kind: "ETH", bucket: "1000x-tp010" });
  });

  test("a market or bucket change gives a panel a new cache entry", () => {
    const btc = panelSeriesCacheKey("p", undefined, undefined, undefined, "BTC", "all");

    expect(panelSeriesCacheKey("p", undefined, undefined, undefined, "ETH", "all")).not.toBe(btc);
    expect(panelSeriesCacheKey("p", undefined, undefined, undefined, "BTC", "1000x-tp010")).not.toBe(btc);
  });
});

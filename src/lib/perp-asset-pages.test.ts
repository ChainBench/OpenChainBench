import { describe, expect, test } from "bun:test";
import { stubPrometheus } from "@/test/prometheus-stub";
import {
  fetchPerpAssetPagesFresh,
  sortPerpRowsByFunding,
  type PerpAssetVenueRow,
} from "./perp-asset-pages";

const cexRow = (
  slug: string,
  allInBps: number,
  funding24hBps: number | null,
): PerpAssetVenueRow => ({
  slug,
  name: slug,
  productSlug: slug,
  venueType: "cex",
  allInBps,
  takerFeeBps: null,
  slippage100kBps: null,
  slippage100kFill: null,
  funding24hBps,
  funding7dBps: null,
  funding30dBps: null,
  funding30dSamples: null,
});

test("CEX rows sort by funding even when they carry an all-in cost", () => {
  const rows = [
    cexRow("binance", 4, 3),
    cexRow("okx", 9, null),
    cexRow("bybit", 6, -1),
  ];
  expect(sortPerpRowsByFunding(rows).map((r) => r.slug)).toEqual([
    "bybit",
    "binance",
    "okx",
  ]);
});

describe("asset page snapshot", () => {
  let unanswered = "";
  stubPrometheus((query) =>
    query.startsWith(unanswered)
      ? []
      : [
          {
            metric: { venue: "hyperliquid", chain: "ETH", asset: "ETH" },
            value: [0, "1"],
          },
        ],
  );

  test("is built when every query answers", async () => {
    unanswered = "none";
    expect(await fetchPerpAssetPagesFresh()).not.toBeNull();
  });

  test.each([
    ["taker fee", "avg_over_time(perp_fees_taker_fee_bps"],
    ["$100k slippage", "avg_over_time(perp_fees_all_in_bps_tier"],
    ["$100k fill share", "count_over_time(perp_fees_all_in_bps_tier"],
    ["funding sample count", "count_over_time(perp_venue_funding_24h_bps"],
  ])("is withheld when the %s query fails", async (_, query) => {
    unanswered = query;
    expect(await fetchPerpAssetPagesFresh()).toBeNull();
  });
});

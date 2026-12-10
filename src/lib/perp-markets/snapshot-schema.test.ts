import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { snapshotSchema } from "./snapshot-schema";

const golden = path.resolve(
  __dirname,
  "../../../harnesses/perp-markets/testdata/snapshot.golden.json",
);

function harnessSnapshot(): unknown {
  return JSON.parse(readFileSync(golden, "utf8"));
}

describe("perp-markets snapshot contract", () => {
  test("the harness output parses", () => {
    const snapshot = snapshotSchema.parse(harnessSnapshot());
    expect(snapshot.venues.map((v) => v.venue)).toEqual([
      "hyperliquid",
      "binance",
      "bybit",
    ]);
    expect(snapshot.markets.length).toBe(11);
  });

  test("a field added by a newer harness is dropped, not refused", () => {
    const raw = harnessSnapshot() as {
      venues: Record<string, unknown>[];
      markets: Record<string, unknown>[];
    };
    const [venue, ...venues] = raw.venues;
    const [market, ...markets] = raw.markets;
    const funding = { ...(market.funding as object), cap: 0.02 };
    const newer = {
      ...raw,
      region: "eu",
      venues: [{ ...venue, uptime: 1 }, ...venues],
      markets: [{ ...market, oi: 1, funding }, ...markets],
    };

    const parsed = snapshotSchema.parse(newer);

    expect(parsed).toEqual(snapshotSchema.parse(harnessSnapshot()));
  });
});

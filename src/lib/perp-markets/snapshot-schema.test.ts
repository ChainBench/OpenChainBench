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
  test("the harness output parses with every field kept", () => {
    const raw = harnessSnapshot();

    const snapshot = snapshotSchema.parse(raw);

    expect(raw).toEqual(snapshot);
    const listed = new Set(snapshot.venues.map((v) => v.venue));
    expect(snapshot.markets.filter((m) => !listed.has(m.venue))).toEqual([]);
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

  test("a field added inside carry is dropped, not refused", () => {
    const raw = harnessSnapshot() as { markets: Record<string, unknown>[] };
    const [market, ...markets] = raw.markets;
    const carry = { intervalHours: 1, longRate: 0.0001, shortRate: -0.00005 };
    const withCarry = (c: object) =>
      snapshotSchema.parse({
        ...raw,
        markets: [{ ...market, carry: c }, ...markets],
      });

    const parsed = withCarry({ ...carry, borrowRate: 0.00002 });

    expect(parsed).toEqual(withCarry(carry));
  });
});

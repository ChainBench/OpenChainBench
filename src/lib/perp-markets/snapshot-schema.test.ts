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
    const listed = new Set(snapshot.venues.map((v) => v.venue));
    expect(snapshot.markets.length).toBeGreaterThan(0);
    expect(snapshot.markets.filter((m) => !listed.has(m.venue))).toEqual([]);
  });

  test("a field the site does not know is refused", () => {
    const raw = harnessSnapshot() as { markets: Record<string, unknown>[] };
    const [first, ...rest] = raw.markets;
    const drifted = { ...raw, markets: [{ ...first, oi: 1 }, ...rest] };
    expect(snapshotSchema.safeParse(drifted).success).toBe(false);
  });
});

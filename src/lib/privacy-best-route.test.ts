import { describe, expect, test } from "bun:test";
import { conditions, eligibility, rankCohort, type CellRow } from "@/lib/privacy-best-route";

const base: CellRow = {
  route: "a",
  cohort: "no_account",
  costBps: 100,
  availability: 0.99,
  feesComplete: true,
  destinationOk: true,
  indicative: false,
  announcedS: null,
  recentOk: true,
  topReason: null,
};

describe("privacy best-route rule", () => {
  test("every condition is required", () => {
    expect(eligibility(base).eligible).toBe(true);
    expect(eligibility({ ...base, costBps: null }).eligible).toBe(false);
    expect(eligibility({ ...base, availability: 0.949 }).eligible).toBe(false);
    expect(eligibility({ ...base, availability: 0.95 }).eligible).toBe(true);
    expect(eligibility({ ...base, feesComplete: false }).eligible).toBe(false);
    expect(eligibility({ ...base, feesComplete: null }).eligible).toBe(false);
    expect(eligibility({ ...base, destinationOk: false }).eligible).toBe(false);
    // Unknown is not yes: an unverified shielded payout is not ranked.
    expect(eligibility({ ...base, destinationOk: null }).eligible).toBe(false);
    expect(eligibility({ ...base, indicative: true }).eligible).toBe(false);
    // Down right now: not ranked on its 24h median.
    expect(eligibility({ ...base, recentOk: false }).eligible).toBe(false);
  });

  test("a negative cost is a real reading and ranks first", () => {
    const r = rankCohort([{ ...base, route: "b", costBps: 20 }, { ...base, route: "c", costBps: -15 }]);
    expect(r.map((x) => x.route)).toEqual(["c", "b"]);
  });

  test("within 10 bps the faster announced route goes first", () => {
    const r = rankCohort([
      { ...base, route: "cheap-slow", costBps: 100, announcedS: 3600 },
      { ...base, route: "fast", costBps: 108, announcedS: 600 },
    ]);
    expect(r[0].route).toBe("fast");
  });

  test("10 bps or more apart, cost decides", () => {
    const r = rankCohort([
      { ...base, route: "cheap-slow", costBps: 100, announcedS: 3600 },
      { ...base, route: "fast", costBps: 111, announcedS: 600 },
    ]);
    expect(r[0].route).toBe("cheap-slow");
  });

  test("an unannounced time never wins a tie", () => {
    const r = rankCohort([
      { ...base, route: "cheap", costBps: 100, announcedS: null },
      { ...base, route: "announced", costBps: 105, announcedS: 60 },
    ]);
    expect(r[0].route).toBe("cheap");
  });

  test("ineligible rows are not ranked", () => {
    const r = rankCohort([{ ...base, route: "x", availability: 0.5 }, { ...base, route: "y" }]);
    expect(r.map((x) => x.route)).toEqual(["y"]);
  });
});

describe("conditions", () => {
  test("eligible iff every condition is true", () => {
    const rows: CellRow[] = [
      base,
      { ...base, destinationOk: null },
      { ...base, costBps: null, topReason: "below_minimum" },
      { ...base, recentOk: false },
    ];
    for (const r of rows) {
      const all = conditions(r).every((c) => c.ok === true);
      expect(all).toBe(eligibility(r).eligible);
    }
  });
});

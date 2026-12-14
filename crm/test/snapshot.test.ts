import { describe, expect, test } from "bun:test";
import { computedToday, parseHistory } from "../lib/snapshot";

describe("parseHistory", () => {
  test("last line of a day wins, torn lines are skipped, sorted by day", () => {
    const raw = [
      '{"day":"2026-09-02","visitors7d":10}',
      '{"day":"2026-09-01","visitors7d":5}',
      '{"day":"2026-09-02","visi',
      '{"day":"2026-09-02","visitors7d":12}',
      "",
    ].join("\n");
    const h = parseHistory(raw);
    expect(h.map((l) => l.day)).toEqual(["2026-09-01", "2026-09-02"]);
    expect(h[1].visitors7d).toBe(12);
  });
  test("empty file", () => {
    expect(parseHistory("")).toEqual([]);
  });
});

describe("computedToday", () => {
  const now = new Date("2026-12-14T09:30:00Z");
  test("a section computed earlier the same UTC day is not run again", () => {
    expect(computedToday({ at: "2026-12-14T00:05:00Z", error: null }, now)).toBe(true);
  });
  test("yesterday's, failed or never computed sections run", () => {
    expect(computedToday({ at: "2026-12-13T23:55:00Z", error: null }, now)).toBe(false);
    expect(computedToday({ at: "2026-12-14T00:05:00Z", error: "429" }, now)).toBe(false);
    expect(computedToday(undefined, now)).toBe(false);
  });
});

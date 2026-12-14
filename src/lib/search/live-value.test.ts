import { describe, expect, test } from "bun:test";
import { fmtLiveValue } from "./live-value";

describe("fmtLiveValue", () => {
  test.each([
    [400, "s", "0.40 s"],
    [900000, "s", "15.0 min"],
    [1036800, "sec", "12.0 d"],
  ])("%p in %p reads %p", (value, unit, shown) => {
    expect(fmtLiveValue(value, unit)).toBe(shown);
  });
});

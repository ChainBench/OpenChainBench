import { describe, expect, test } from "bun:test";
import { fmtDataValue } from "./data-api-stats";

describe("fmtDataValue in true seconds", () => {
  test.each([
    [7200, "2.0 h"],
    [1036800, "12.0 d"],
  ])("%p s reads %p", (seconds, shown) => {
    expect(fmtDataValue(seconds, "sec")).toBe(shown);
  });
});

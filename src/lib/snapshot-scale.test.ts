import { expect, test } from "bun:test";
import { snapshotScale } from "./snapshot-scale";

test("a zero keeps the log scale of the other lines and sits on the floor", () => {
  const withZero = snapshotScale([0, 0.0003, 0.01, 2]);
  const without = snapshotScale([0.0003, 0.01, 2]);

  expect(withZero.log).toBe(true);
  expect(withZero.min).toBe(0);
  expect(withZero.project(0)).toBe(0);
  expect(withZero.project(0.01)).toBe(without.project(0.01));
  expect(withZero.project(0.0003)).toBeGreaterThan(0);
  expect(withZero.project(2)).toBe(1);
});

test("values of one order of magnitude stay linear", () => {
  const scale = snapshotScale([2, 4, 6]);

  expect(scale.log).toBe(false);
  expect([2, 4, 6].map(scale.project)).toEqual([0, 0.5, 1]);
});

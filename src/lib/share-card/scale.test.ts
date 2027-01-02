import { expect, test } from "bun:test";
import { spreadLabels, valueScale } from "./scale";

test("a spread of ten times or more uses a log scale with a tick per power of ten", () => {
  const scale = valueScale([0.5, 3, 200]);
  expect(scale.log).toBe(true);
  expect(scale.ticks).toEqual([1, 10, 100]);
  expect([scale.position(0.5), scale.position(200)]).toEqual([0, 1]);
});

test.each([
  ["positive", [60, 100], [60, 70, 80, 90, 100]],
  ["negative to positive", [-40, 40], [-40, -20, 0, 20, 40]],
  ["flat", [7, 7], [7]],
  ["empty", [], [0, 0.25, 0.5, 0.75, 1]],
])("a %s field uses a linear scale", (_, values, ticks) => {
  const scale = valueScale(values);
  expect(scale.log).toBe(false);
  expect(scale.ticks).toEqual(ticks);
});

test.each([
  ["apart already", [10, 100], [10, 100]],
  ["touching", [50, 52, 54], [50, 70, 90]],
  ["piled at the bottom", [195, 196, 197], [160, 180, 200]],
])("labels %s are spaced within the chart", (_, wanted, placed) => {
  expect(spreadLabels(wanted, 20, 200)).toEqual(placed);
});

import { expect, test } from "bun:test";
import { printedTicks, spreadLabels, valueScale } from "./scale";

test.each([
  ["above zero", [0.5, 3, 200], [1, 10, 100]],
  ["with a zero", [0, 0.3, 3, 200], [0, 1, 10, 100]],
])("log ticks %s", (_, values, ticks) => {
  const scale = valueScale(values);
  expect(scale.log).toBe(true);
  expect(scale.ticks).toEqual(ticks);
  expect(scale.position(200)).toBe(1);
});

test.each([
  ["positive", [60, 100], [60, 70, 80, 90, 100]],
  ["negative to positive", [-40, 40], [-40, -20, 0, 20, 40]],
  ["negative with a wide spread", [-5, 1, 20], [0, 10, 20]],
  ["flat", [7, 7], [7]],
])("linear ticks, %s", (_, values, ticks) => {
  const scale = valueScale(values);
  expect(scale.log).toBe(false);
  expect(scale.ticks).toEqual(ticks);
});

test("a tick printed like another one is dropped", () => {
  const ticks = printedTicks([40, 40.5, 41, 41.5, 42], (value) =>
    String(Math.round(value)),
  );
  expect(ticks).toEqual([
    { value: 42, text: "42" },
    { value: 41, text: "41" },
    { value: 40, text: "40" },
  ]);
});

test.each([
  ["apart already", [10, 100], [10, 100]],
  ["touching", [50, 52, 54], [50, 70, 90]],
  ["piled at the bottom", [195, 196, 197], [160, 180, 200]],
])("labels %s are spaced within the chart", (_, wanted, placed) => {
  expect(spreadLabels(wanted, 20, 200)).toEqual(placed);
});

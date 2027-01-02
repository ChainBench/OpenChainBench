import { expect, test } from "bun:test";
import { barSpans } from "./board";

test.each([
  [
    "gains",
    [40, 20, 0],
    [
      [0, 1],
      [0, 0.5],
      [0, 0],
    ],
  ],
  [
    "losses, smallest shortest",
    [-10, -20, -40],
    [
      [0, 0.25],
      [0, 0.5],
      [0, 1],
    ],
  ],
  [
    "both, either side of zero",
    [-10, 30],
    [
      [0, 0.25],
      [0.25, 0.75],
    ],
  ],
  [
    "nothing but zeros",
    [0, 0],
    [
      [0, 0],
      [0, 0],
    ],
  ],
])("bar spans of %s", (_, values, spans) => {
  expect(barSpans(values).map(({ start, length }) => [start, length])).toEqual(
    spans,
  );
});

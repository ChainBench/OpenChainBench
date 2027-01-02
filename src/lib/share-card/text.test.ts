import { expect, test } from "bun:test";
import { layoutTitle } from "./text";
import { CONTENT_WIDTH } from "./theme";

const layout = (title: string, figure: string) =>
  layoutTitle({ title, figure }, CONTENT_WIDTH).lines;

test.each([
  ["short", "Lighter posts the lowest all-in cost at 0.0031%", "0.0031%", 1],
  [
    "long",
    "PublicNode is the only one of the 12 free public Starknet RPC endpoints " +
      "measured above the 50 % success floor " +
      "(3 others have no success figure), at 120 ms",
    "120 ms",
    2,
  ],
])("a %s title keeps every word", (_, title, figure, count) => {
  const lines = layout(title, figure);
  expect(lines).toHaveLength(count);
  expect(
    lines
      .flat()
      .map((word) => word.text)
      .join(" "),
  ).toBe(title);
});

test("only the figure at the end is accented, in one piece", () => {
  const words = layout(
    "A, B and 5 more all post the lowest incidents, tied at 5 ms",
    "5 ms",
  ).flat();
  expect(words.filter((word) => word.accent)).toEqual([
    { text: "5 ms", accent: true },
  ]);
  expect(words.at(-1)?.accent).toBe(true);
});

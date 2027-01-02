import { expect, test } from "bun:test";
import { layoutTitle } from "./text";

const lineTexts = (title: string, figure: string | null) =>
  layoutTitle({ title, figure }, 1424).lines.map((line) => line.map((w) => w.text).join(" "));

test.each([
  ["Lighter posts the lowest all-in cost at 0.0031%", "0.0031%", 1],
  [
    "PublicNode is the only one of the 12 free public Starknet RPC endpoints measured above the 50 % success floor (3 others have no success figure), at 120 ms",
    "120 ms",
    2,
  ],
])("%s takes the lines it needs, two at most", (title, figure, lines) => {
  const shown = lineTexts(title, figure);
  expect(shown).toHaveLength(lines);
  expect(shown.join(" ")).toBe(title);
});

test("only the figure at the end is accented, in one piece", () => {
  const { lines } = layoutTitle(
    { title: "A, B and 5 more all post the lowest incidents, tied at 5 ms", figure: "5 ms" },
    1424,
  );
  expect(lines.flat().filter((w) => w.accent)).toEqual([{ text: "5 ms", accent: true }]);
  expect(lines.flat().at(-1)?.accent).toBe(true);
});

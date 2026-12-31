import { expect, test } from "bun:test";
import { servedProductSlug } from "./served-products";

test.each([
  ["usdc", "usdc"],
  ["kraken-por", "kraken"],
  ["bonkbot", null],
])("%s links to %p", (slug, expected) => {
  expect(servedProductSlug(slug, ["USDC", "kraken"])).toBe(expected);
});

import { expect, test } from "bun:test";
import { perpVenueDisplayName } from "./perp-venue-name";

test.each([
  ["gmx", "GMX"],
  ["jupiter", "Jupiter Perps"],
  ["dydx", "dYdX v4"],
  ["not-a-venue", "not-a-venue"],
])("perp-markets venue %s reads as %s", (slug, name) => {
  expect(perpVenueDisplayName(slug)).toBe(name);
});

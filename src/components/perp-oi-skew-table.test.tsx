import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PerpOiSkewTable } from "./perp-oi-skew-table";

test("a split that rounds to 50 / 50 shows a skew of 0%", () => {
  const row = {
    symbol: "BTC",
    venue: "gmx",
    venueSymbol: "BTC/USD [BTC-USDC]",
    longUsd: 5_740_000,
    shortUsd: 5_646_425,
    longShare: 0.5041,
    skew: 0.0082,
  };

  const html = renderToStaticMarkup(
    <PerpOiSkewTable rows={[row]} venueNames={{ gmx: "GMX" }} />,
  );
  const cells = [...html.matchAll(/<td[^>]*>([^<]*)/g)].map((m) => m[1]);

  expect(cells.slice(0, 2)).toEqual(["50% / 50%", "0%"]);
});

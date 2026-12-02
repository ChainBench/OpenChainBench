import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  draftPlaceholderForSpec,
  loadSpecsUncached,
} from "@/lib/materialize/load";
import { overlayEditorial } from "@/lib/spec";
import { LinkifiedText } from "./linkified-text";

const IRONFLOW_LINK = /<a [^>]*href="[^"]*ironflow\.sh[^"]*"[^>]*>ironflow\.sh<\/a>/;

test("the live spec's credit renders as a link", async () => {
  const specs = await loadSpecsUncached();
  const spec = specs.find((s) => s.slug === "perp-liq-rate");
  if (!spec) throw new Error("perp-liq-rate spec missing");
  const stored = { ...draftPlaceholderForSpec(spec), dataCredit: undefined };

  const credit = overlayEditorial(stored, spec).dataCredit;
  const html = renderToStaticMarkup(<LinkifiedText text={credit ?? ""} />);

  expect(html).toContain("Hyperliquid liquidation data provided by Ironflow (");
  expect(html).toMatch(IRONFLOW_LINK);
});

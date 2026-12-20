import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  draftPlaceholderForSpec,
  loadSpecsUncached,
} from "@/lib/materialize/load";
import { outboundHref } from "@/lib/outbound-click";
import { overlayEditorial } from "@/lib/spec";
import { LinkifiedText } from "./linkified-text";
import { MethodologyBullets } from "./methodology-bullets";

test.each([
  {
    slug: "perp-liq-rate",
    lead: "Hyperliquid liquidation data provided by Ironflow (",
    href: "https://ironflow.sh",
    label: "ironflow.sh",
  },
  {
    slug: "reserve-report-freshness",
    lead: "Reserve report data provided by Aevum Protocol (",
    href: "https://aevumprotocol.io/watch",
    label: "aevumprotocol.io/watch",
  },
])("$slug credit renders as a link", async ({ slug, lead, href, label }) => {
  const specs = await loadSpecsUncached();
  const spec = specs.find((s) => s.slug === slug);
  if (!spec) throw new Error(`${slug} spec missing`);
  const stored = { ...draftPlaceholderForSpec(spec), dataCredit: undefined };

  const credit = overlayEditorial(stored, spec).dataCredit;
  const html = renderToStaticMarkup(<LinkifiedText text={credit ?? ""} />);

  expect(html).toContain(lead);
  expect(html).toContain(`href="${outboundHref(href)}"`);
  expect(html).toContain(`>${label}</a>`);
});

test("reserve-report-freshness methodology links Aevum Watch", async () => {
  const specs = await loadSpecsUncached();
  const spec = specs.find((s) => s.slug === "reserve-report-freshness");
  if (!spec) throw new Error("reserve-report-freshness spec missing");
  const { methodology } = overlayEditorial(draftPlaceholderForSpec(spec), spec);

  const html = renderToStaticMarkup(
    <MethodologyBullets bullets={methodology} />,
  );

  expect(html).toContain(
    `href="${outboundHref("https://aevumprotocol.io/watch")}"`,
  );
});

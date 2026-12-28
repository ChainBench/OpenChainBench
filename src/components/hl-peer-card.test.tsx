import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { HlPeerCard } from "./hl-peer-card";

test.each([
  ["axiom", true],
  ["0x1234567890abcdef1234567890abcdef12345678", false],
])("%s peer card links to a product page: %p", (slug, linked) => {
  const html = renderToStaticMarkup(<HlPeerCard slug={slug} name="Peer" fees="$12.0K" />);
  expect(html.includes(`href="/products/${slug}#hl"`)).toBe(linked);
  expect(html).toContain("$12.0K");
});

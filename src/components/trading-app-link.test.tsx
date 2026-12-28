import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { TradingAppLink } from "./trading-app-link";

test.each([
  ["trojan", ["/products/trojan#trading-app"]],
  ["bloom", []],
])("%s links to its product page only when it is served", (slug, hrefs) => {
  const html = renderToStaticMarkup(
    <TradingAppLink slug={slug} name={slug} productSlugs={["trojan"]} />,
  );
  expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(hrefs);
  expect(html).toContain(slug);
});

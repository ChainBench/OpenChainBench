import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Shell } from "../components/shell";
import type { Snapshot } from "../lib/snapshot";
import { WINDOWS } from "../lib/window";

const snap = { status: {}, budget: { used: 0, limit: 2400 }, refreshedAt: null, posthogConfigured: true } as unknown as Snapshot;
const render = (props: { view?: string; refreshFlag?: string | string[] }) =>
  renderToStaticMarkup(
    <Shell current="/pages" snapshot={snap} window={WINDOWS["7d"]} {...props}>
      body
    </Shell>,
  );

describe("Shell", () => {
  test("the window switch keeps the page's view", () => {
    expect(render({ view: "q=sol&sort=change" })).toContain('href="/pages?q=sol&amp;sort=change&amp;w=24h"');
  });

  test("a repeated refresh flag renders the page without a notice", () => {
    const html = render({ refreshFlag: ["ok", "errors"] });
    expect(html).toContain("body");
    expect(html).not.toContain("Refreshed");
  });
});

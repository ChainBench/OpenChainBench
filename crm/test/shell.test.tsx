import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type PagePeriod, Shell } from "../components/shell";
import type { Snapshot } from "../lib/snapshot";
import { WINDOWS } from "../lib/window";

const snap = { status: {}, budget: { used: 0, limit: 2400 }, refreshedAt: null, posthogConfigured: true } as unknown as Snapshot;
const render = (props: {
  view?: string;
  refreshFlag?: string | string[];
  period?: PagePeriod;
}) =>
  renderToStaticMarkup(
    <Shell current="/pages" snapshot={snap} window={WINDOWS["7d"]} {...props}>
      body
    </Shell>,
  );

describe("Shell", () => {
  test("the window switch keeps the page's view", () => {
    expect(render({ view: "q=sol&sort=change" })).toContain('href="/pages?q=sol&amp;sort=change&amp;w=24h"');
  });

  test("a page with its own period replaces the reporting window", () => {
    const html = render({
      period: {
        caption: "3 Mar to 9 Mar 2026",
        options: [
          { label: "7 d", href: "/pages", current: true },
          { label: "30 d", href: "/pages?d=30", current: false },
        ],
      },
    });
    expect(html).toContain("3 Mar to 9 Mar 2026");
    expect(html).toContain('href="/pages?d=30"');
    expect(html).not.toContain("24 h");
    expect(html).not.toContain("Last 7 days");
  });

  test("a repeated refresh flag renders the page without a notice", () => {
    const html = render({ refreshFlag: ["ok", "errors"] });
    expect(html).toContain("body");
    expect(html).not.toContain("Refreshed");
  });
});

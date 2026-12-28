import { afterEach, beforeEach, expect, type Mock, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as providers from "@/lib/providers";
import { TerminalFillSection } from "./terminal-fill-section";
import { TradingAppVolumeSection } from "./trading-app-volume-section";

const APPS = [
  { slug: "axiom", name: "Axiom" },
  { slug: "infinex", name: "Infinex" },
];
const harnessJson = {
  last_closed_day: "2026-12-27",
  apps: APPS.map((app) => ({ ...app, days: [{ day: "2026-12-27", usd: 100 }] })),
  terminals: APPS.map((app) => ({
    ...app,
    healthy: true,
    ranked: true,
    loss_bps: { median: 90, p90: 140, n: 200 },
  })),
};
let spies: Mock<(...args: never[]) => unknown>[] = [];

beforeEach(() => {
  const { preconnect } = globalThis.fetch;
  spies = [
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(async () => Response.json(harnessJson), { preconnect }),
    ),
    spyOn(providers, "getProviderSlugs").mockResolvedValue(["axiom"]),
  ];
});
afterEach(() => spies.forEach((spy) => spy.mockRestore()));

test.each([
  { table: "volume", Section: TradingAppVolumeSection },
  { table: "fill", Section: TerminalFillSection },
])("the $table table links only apps with a served product page", async ({ Section }) => {
  const html = renderToStaticMarkup(await Section({}));
  expect(html).toContain("Infinex");
  expect(html).toContain('href="/products/axiom#trading-app"');
  expect(html).not.toContain('href="/products/infinex');
});

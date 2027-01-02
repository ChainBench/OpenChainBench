import { expect, test } from "bun:test";
import { scopeInUrl, scopeMenus } from "./scope-menus";

const option = (value: string, label = value) => ({ value, label });

const bench = {
  dimensions: {
    chain: [option("ETH"), option("BTC")],
    bucket: [option("25", "$25"), option("1000", "$1,000")],
    tier: [option("public", "Public"), option("keyed", "API key")],
  },
  dimensionLabels: { bucket: "Order size" },
};

test("the menus carry the page's names", () => {
  const names = scopeMenus(bench).map(({ label }) => label);
  expect(names).toEqual(["Chain", "Order size", "Access"]);
});

test.each([
  ["?chain=BTC&bucket=25", { chain: "BTC", bucket: "25" }],
  ["?bucket=25#tier=keyed", { bucket: "25", tier: "keyed" }],
  ["?tier=keyed", { tier: "keyed" }],
  ["?chain=DOGE&bucket=all#tier=gold", {}],
])("the page at %s opens the dialog on its own view", (query, scope) => {
  const url = new URL(query, "https://openchainbench.com/benchmarks/x");
  expect(scopeInUrl(url, scopeMenus(bench))).toEqual(scope);
});

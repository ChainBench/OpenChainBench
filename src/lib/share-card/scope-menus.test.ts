import { expect, test } from "bun:test";
import { scopeInUrl, scopeMenus } from "./scope-menus";

const option = (value: string, label = value) => ({ value, label });

const bench = {
  aggregateFilters: { chain: "ETH" },
  dimensions: {
    chain: [option("BTC"), option("ETH")],
    region: [option("all", "All regions"), option("eu", "Europe")],
    bucket: [option("1000", "$1,000"), option("25", "$25")],
    tier: [option("public", "Public"), option("keyed", "API key")],
  },
  dimensionLabels: { bucket: "Order size" },
};

test("each menu starts on what the card draws without it", () => {
  const menus = scopeMenus(bench).map(({ label, unset, options }) => [
    label,
    unset,
    ...options.map((o) => o.label),
  ]);
  expect(menus).toEqual([
    ["Chain", "ETH", "BTC"],
    ["Region", "All", "Europe"],
    ["Order size", "$1,000", "$25"],
    ["Access", "Public", "API key"],
  ]);
});

test.each([
  ["?chain=BTC&bucket=25", { chain: "BTC", bucket: "25" }],
  ["?bucket=25#tier=keyed", { bucket: "25", tier: "keyed" }],
  ["?tier=keyed", { tier: "keyed" }],
  ["?chain=ETH", {}],
  ["?chain=DOGE&bucket=all#tier=gold", {}],
])("the page at %s opens the dialog on its own view", (query, scope) => {
  const url = new URL(query, "https://openchainbench.com/benchmarks/x");
  expect(scopeInUrl(url, scopeMenus(bench))).toEqual(scope);
});

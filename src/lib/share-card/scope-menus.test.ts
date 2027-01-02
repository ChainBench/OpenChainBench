import { expect, test } from "bun:test";
import { scopeInUrl, scopeMenus } from "./scope-menus";

const option = (value: string, label = value) => ({ value, label });

const bench = {
  aggregateFilters: { chain: "ETH", bucket: "1000" },
  dimensions: {
    chain: [option("BTC"), option("ETH")],
    region: [option("all", "All regions"), option("eu", "Europe")],
    bucket: [option("1000", "$1,000"), option("25", "$25")],
    tier: [option("public", "Public"), option("keyed", "API key")],
  },
  dimensionLabels: { bucket: "Order size" },
};
const wallets = {
  dimensions: {
    chain: [option("all", "Solana"), option("base", "Base")],
    kind: [option("eoa", "EOA"), option("contract", "Contract")],
  },
};

const read = (b: Parameters<typeof scopeMenus>[0]) =>
  scopeMenus(b).map(({ label, unset, options }) => [
    label,
    unset,
    ...options.map((o) => o.label),
  ]);

test("each menu starts on what the card draws without it", () => {
  expect(read(bench)).toEqual([
    ["Chain", "ETH", "BTC"],
    ["Region", "All", "Europe"],
    ["Order size", "$1,000", "$25"],
    ["Access", "Public", "API key"],
  ]);
  expect(read(wallets)).toEqual([
    ["Chain", "Solana", "Base"],
    ["Kind", "All", "EOA", "Contract"],
  ]);
});

test.each([
  ["?chain=BTC&bucket=25", { chain: "BTC", bucket: "25" }, bench],
  ["?bucket=25#tier=keyed", { bucket: "25", tier: "keyed" }, bench],
  ["?tier=keyed", { tier: "keyed" }, bench],
  ["?chain=ETH", {}, bench],
  ["?chain=DOGE&bucket=all#tier=gold", {}, bench],
  ["", { kind: "eoa" }, wallets],
  ["?chain=base&kind=contract", { chain: "base", kind: "contract" }, wallets],
])("the page at '%s' opens the dialog on its own view", (query, scope, b) => {
  const url = new URL(query, "https://openchainbench.com/benchmarks/x");
  expect(scopeInUrl(url, scopeMenus(b))).toEqual(scope);
});

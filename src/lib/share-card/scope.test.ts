import { expect, test } from "bun:test";
import type { MetricPanel } from "@/types/benchmark";
import { sliceLabels } from "./scope";

const option = (value: string, label: string) => ({ value, label });

const trades = {
  aggregateFilters: { chain: "ETH", kind: "buy", bucket: "1000" },
  dimensions: {
    chain: [option("ETH", "ETH"), option("BTC", "BTC")],
    region: [option("all", "All regions"), option("eu", "Europe")],
    kind: [option("buy", "Buy XMR (default)"), option("sell", "Sell XMR")],
    bucket: [option("25", "$25"), option("1000", "$1,000")],
    tier: [option("public", "Public"), option("keyed", "API key")],
  },
};
const wallets = {
  dimensions: {
    chain: [option("all", "Solana"), option("base", "Base")],
    kind: [option("eoa", "EOA"), option("contract", "Contract")],
  },
};
const sliced = { ...trades, headlineSlice: "buy XMR, $1,000, no account" };

const panel = (metric: string): MetricPanel => ({
  id: "panel",
  label: "Panel",
  metric,
  unit: "pct",
  higherIsBetter: true,
  values: {},
});

test.each([
  [
    "the pinned and default options",
    trades,
    {},
    ["ETH", "Buy XMR", "$1,000", "Public"],
  ],
  [
    "the chosen option in place of the default",
    trades,
    { chain: "BTC", region: "eu", bucket: "25", tier: "keyed" },
    ["BTC", "Europe", "Buy XMR", "$25", "API key"],
  ],
  ["the written slice", sliced, {}, ["Buy XMR, $1,000, no account"]],
  [
    "options once a written slice is filtered",
    sliced,
    { kind: "sell" },
    ["ETH", "Sell XMR", "$1,000", "Public"],
  ],
  ["the name given to the unfiltered view", wallets, {}, ["Solana"]],
  [
    "a first option only once it is chosen",
    wallets,
    { kind: "eoa" },
    ["Solana", "EOA"],
  ],
  ["nothing without dimensions", {}, {}, []],
])("the slice is %s", (_, bench, filters, labels) => {
  expect(sliceLabels(bench, filters, null)).toEqual(labels);
});

test.each([
  [
    "every selector",
    'a{chain="ETH"} / b{x="1",chain="ETH"}',
    ["ETH", "Public"],
  ],
  [
    "every selector that narrows the chain",
    'a{chain="ETH"} > 0 and b{chain=~".*"}',
    ["ETH", "Public"],
  ],
  ["no selector but a catch-all", 'a{chain=~".*"}', ["Public"]],
  ["only one selector", 'a{chain="ETH"} / b{x="1"}', ["Public"]],
  ["no selector", "a", ["Public"]],
])("a panel query with the option in %s", (_, metric, labels) => {
  expect(sliceLabels(sliced, {}, panel(metric))).toEqual(labels);
});

test("a panel that ignores the chosen option does not claim it", () => {
  const shown = sliceLabels(
    trades,
    { bucket: "25", tier: "keyed" },
    panel('a{chain="ETH"}'),
  );
  expect(shown).toEqual(["ETH", "API key"]);
});

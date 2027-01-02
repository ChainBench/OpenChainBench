import { describe, expect, test } from "bun:test";
import { answerTopResults } from "./answers-top-results";
import type { ProviderResult } from "@/types/benchmark";

const row = (slug: string, p50: number, availability?: ProviderResult["availability"]): ProviderResult =>
  ({ slug, name: slug, availability, ms: { p50, p90: p50, p99: p50, mean: p50 } }) as unknown as ProviderResult;

const links = (rows: ProviderResult[], products: string[], higherIsBetter = false) =>
  answerTopResults({ results: rows, higherIsBetter }, products).map((r) => [r.result.slug, r.productSlug]);

describe("answerTopResults", () => {
  test("an aliased row keeps its place and links to its product", () => {
    expect(links([row("usdc", 30), row("kraken-por", 10)], ["usdc", "kraken"])).toEqual([
      ["kraken-por", "kraken"],
      ["usdc", "usdc"],
    ]);
  });

  test("rows without a product page, regions and empty rows are left out", () => {
    const rows = [row("all-markets", 1), row("eu-west", 2), row("usdt", 0), row("usdc", 30)];
    expect(links(rows, ["usdc", "usdt", "eu-west"])).toEqual([["usdc", "usdc"]]);
  });

  test("the five best rows, in the bench's direction", () => {
    const slugs = ["usdc", "usdt", "pyusd", "usdg", "usdp", "dai"];
    const rows = slugs.map((slug, i) => row(slug, i + 1));
    expect(links(rows, slugs, true).map(([slug]) => slug)).toEqual(["dai", "usdp", "usdg", "pyusd", "usdt"]);
  });

  test("a live zero heads the list on a lower-is-better bench that declares zero_is_a_value", () => {
    const rows = [row("solana", 0.0004, "live"), row("nano", 0, "live"), row("tron", 0, "unavailable")];
    const top = answerTopResults({ results: rows, higherIsBetter: false, zeroIsAValue: true }, ["solana", "nano", "tron"]);
    expect(top.map((r) => r.result.slug)).toEqual(["nano", "solana"]);
  });
});

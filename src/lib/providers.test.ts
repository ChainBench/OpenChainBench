import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getProviderRegistry } from "@/data/provider-registry";
import { logoPath } from "@/lib/logo-manifest";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import { buildProvidersFromBenches, canonicalize } from "./providers";

// The 2026-09-22 SEO audit: /hyperliquid/tuleep 308s to /products/tuleep,
// which 404s, because the builder leaderboard publishes a short slug while
// the registry key carries the domain. "tuleep" is the largest single query
// on the property — 273 impressions at position 8.31 with zero clicks — and
// the page behind it did not exist.

describe("product slug aliases", () => {
  test("the leaderboard slugs resolve to their registry keys", () => {
    expect(canonicalize("tuleep").slug).toBe("tuleep-trade");
    expect(canonicalize("mass-money").slug).toBe("mass-dot-money");
  });

  test("a canonical slug resolves to itself", () => {
    expect(canonicalize("tuleep-trade").slug).toBe("tuleep-trade");
    expect(canonicalize("gram").slug).toBe("gram");
  });

  test("BlockVectra keeps its casing where only the slug is known", () => {
    expect(canonicalize("blockvectra").name).toBe("BlockVectra");
  });

  test("known rebrands still resolve", () => {
    expect(canonicalize("ton").slug).toBe("gram");
    expect(canonicalize("vertex").slug).toBe("nado");
    expect(canonicalize("proliquid").slug).toBe("tuleep-trade");
  });

  test.each(["constructor", "__proto__"])("%s is an ordinary unknown slug", (slug) => {
    expect(canonicalize(slug).slug).toBe(slug);
    expect(canonicalize(slug).name).toBeString();
  });

  test("case does not matter, the rewrites pass through whatever was linked", () => {
    expect(canonicalize("Tuleep").slug).toBe("tuleep-trade");
  });

  test("BlockReq keeps its casing where only the slug is known", () => {
    expect(canonicalize("blockreq").name).toBe("BlockReq");
  });
});

describe("reserve report issuers", () => {
  test.each([
    ["pyusd", "pyusd", "Paxos PYUSD", "/logos/pyusd.svg"],
    ["usdg", "usdg", "Paxos USDG", "/logos/usdg.svg"],
    ["usdp", "usdp", "Paxos USDP", "/logos/usdp.svg"],
    ["kraken-por", "kraken", "Kraken", "/logos/kraken.svg"],
  ])("%s has a product page entry and a logo", (row, slug, name, logo) => {
    expect(canonicalize(row)).toEqual({ slug, name });
    expect(logoPath(row)).toBe(logo);
    expect(existsSync(join(process.cwd(), "public", logo))).toBe(true);
    const entry = getProviderRegistry(slug);
    expect(entry?.url).toStartWith("https://");
    expect(entry?.description).toBeTruthy();
  });
});

describe("buildProvidersFromBenches", () => {
  const zero = { ...perpFeesRow("hyperliquid", undefined, 0), availability: "live" as const };
  test.each([
    ["a ranked zero is a value on a bench that counts 0", true, zero, true],
    ["a ranked zero stays missing data elsewhere", false, zero, undefined],
    ["an unranked row's placeholder zero stays missing data", true, { ...zero, unrankedLabel: "Not sold here" }, undefined],
  ])("%s", (_, zeroIsAValue, row, expected) => {
    const board = perpFeesBoard({ zeroIsAValue, results: [row, perpFeesRow("lighter")] });

    const profile = buildProvidersFromBenches([board]).find((p) => p.slug === "hyperliquid");

    expect(profile?.appearances[0].zeroIsAValue).toBe(expected);
  });

  const costs = { gains: 5, gmx: 5, lighter: 7 };
  const rows = Object.entries(costs).map(([slug, p50]) => perpFeesRow(slug, undefined, p50));
  test.each([
    ["the headline cohort", { results: rows }],
    ["a tier cohort", { results: [], tierResults: { keyed: rows } }],
  ])("equal values share a rank and a win in %s", (_, over) => {
    const profiles = buildProvidersFromBenches([perpFeesBoard(over)]);

    const standing = Object.keys(costs).map((slug) => {
      const profile = profiles.find((p) => p.slug === slug);
      return [profile?.appearances[0].rank, profile?.wins];
    });
    expect(standing).toEqual([[1, 1], [1, 1], [3, 0]]);
  });
});

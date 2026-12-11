import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { draftPlaceholderForSpec, loadSpecsUncached } from "@/lib/materialize/load";
import { LedgerTable } from "./ledger-table";
import type { Benchmark } from "@/types/benchmark";

const EXPECTED_RESULT_PCT: Record<string, number> = {
  nova: -32.5,
  gains: -32.5365,
  "nova-x1000": -35.3846,
  "aster-shield-profit": -35.749,
  papertrade: -46.1528,
  "aster-shield-flat": -68.7384,
  moon: -7.66667,
};

async function highLeverageEv(
  values: Record<string, number> = EXPECTED_RESULT_PCT,
): Promise<Benchmark> {
  const spec = (await loadSpecsUncached()).find((s) => s.slug === "perp-high-leverage-ev");
  if (!spec) throw new Error("perp-high-leverage-ev spec missing");
  const draft = draftPlaceholderForSpec(spec);
  return {
    ...draft,
    status: "live",
    results: draft.results.map((r) => {
      const v = values[r.slug];
      return {
        ...r,
        ms: { p50: v, p90: v, p99: v, mean: v },
        successRate: 100,
        unrankedLabel: r.slug === "moon" ? "Provisional" : undefined,
      };
    }),
  };
}

function deltaCell(html: string, name: string): string {
  const row = html.split("<tr").find((r) => r.includes(`>${name}<`));
  if (!row) throw new Error(`no row for ${name}`);
  const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) =>
    m[1].replace(/<[^>]+>/g, ""),
  );
  const value = cells.findIndex((c) => /^-?\d+\.\d+%$/.test(c));
  const delta = cells[value + 1];
  if (delta === undefined) throw new Error(`no delta cell for ${name}`);
  return delta;
}

describe("Δ field on a board where every value is negative", () => {
  test.each([
    ["Nova x500", "+22%"],
    ["Aster Shield, flat fee", "−64%"],
    ["moon.com", "—"],
  ])("%s reads %s against the ranked field", async (name, expected) => {
    const html = renderToStaticMarkup(<LedgerTable benchmark={await highLeverageEv()} />);
    expect(deltaCell(html, name)).toBe(expected);
  });
});

describe("Δ field on a board whose values cross zero", () => {
  test.each(["Nova x500", "Aster Shield, flat fee"])("%s reads -", async (name) => {
    const board = await highLeverageEv({ ...EXPECTED_RESULT_PCT, nova: 12.5 });
    const html = renderToStaticMarkup(<LedgerTable benchmark={board} />);
    expect(deltaCell(html, name)).toBe("-");
  });
});

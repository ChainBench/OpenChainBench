import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { draftPlaceholderForSpec, loadSpecsUncached } from "@/lib/materialize/load";
import { LedgerTable } from "./ledger-table";
import type { Benchmark, MetricPanel } from "@/types/benchmark";

const RESULT_PCT: Record<string, number> = {
  nova: -32.5,
  gains: -32.5365,
  "nova-x1000": -35.3846,
  "aster-shield-profit": -35.749,
  papertrade: -46.1528,
  "aster-shield-flat": -68.7384,
  moon: -7.66667,
};

async function highLeverageEv(
  values: Record<string, number> = RESULT_PCT,
  successRate: Record<string, number> = {},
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
        availability: "live" as const,
        successRate: successRate[r.slug] ?? 100,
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
  test.each([
    ["Nova x500", 12.5],
    ["Aster Shield, flat fee", 12.5],
    ["Nova x500", 400],
    ["Aster Shield, flat fee", 400],
  ])("%s reads - when Nova reads %d", async (name, nova) => {
    const board = await highLeverageEv({ ...RESULT_PCT, nova });
    const html = renderToStaticMarkup(<LedgerTable benchmark={board} />);
    expect(deltaCell(html, name)).toBe("-");
  });

  test("the Δ field header does not offer a sort when no ranked row has a value", async () => {
    const base = await highLeverageEv(RESULT_PCT, { "aster-shield-profit": 30 });
    const cost: MetricPanel = {
      id: "cost",
      label: "Cost",
      metric: "cost",
      unit: "pct",
      higherIsBetter: false,
      values: { "aster-shield-profit": 5 },
      seriesByProvider: {},
    };
    const html = renderToStaticMarkup(
      <LedgerTable benchmark={{ ...base, metricPanels: [cost] }} activePanel={cost} />,
    );
    expect(html).toMatch(/<th[^>]*>\s*Δ field\s*<\/th>/);
  });

  test("the Δ field header does not offer a sort", async () => {
    const board = await highLeverageEv({ ...RESULT_PCT, nova: 400 });
    const html = renderToStaticMarkup(<LedgerTable benchmark={board} />);
    expect(html).toMatch(/<th[^>]*>\s*Δ field\s*<\/th>/);
    expect(html).not.toMatch(/<button[^>]*><span>Δ field<\/span>/);
  });
});

describe("Δ field next to a row left out of the ranking", () => {
  test("a Provisional row above zero leaves the ranked deltas", async () => {
    const board = await highLeverageEv({ ...RESULT_PCT, moon: 5 });
    const html = renderToStaticMarkup(<LedgerTable benchmark={board} />);
    expect(deltaCell(html, "Nova x500")).toBe("+22%");
  });

  test("a row under the success floor stays out of the field mean", async () => {
    const board = await highLeverageEv({ ...RESULT_PCT, "aster-shield-profit": 12.5 }, { "aster-shield-profit": 30 });
    const html = renderToStaticMarkup(<LedgerTable benchmark={board} />);
    expect(deltaCell(html, "Nova x500")).toBe("+25%");
  });
});

describe("Δ field on a lower-is-better column with a gap", () => {
  test("a provider without a value leaves the others' deltas", async () => {
    const base = await highLeverageEv();
    const cost: Record<string, number> = { nova: 1, gains: 2, papertrade: 3 };
    const board: Benchmark = {
      ...base,
      higherIsBetter: false,
      ledgerColumns: [{ label: "Cost", panel: "cost" }],
      metricPanels: [
        { id: "cost", label: "Cost", metric: "cost", unit: "pct", higherIsBetter: false, values: cost, seriesByProvider: {} },
      ],
    };
    const html = renderToStaticMarkup(<LedgerTable benchmark={board} />);
    expect(deltaCell(html, "Nova x500")).toBe("−50%");
  });
});

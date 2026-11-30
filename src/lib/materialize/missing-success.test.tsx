import { afterAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChainHeadingsSummary } from "@/components/chain-headings-summary";
import { LedgerTable } from "@/components/ledger-table";
import { PublicEndpointsSection } from "@/components/public-endpoints-section";
import { StaticLedger } from "@/components/static-ledger";
import { renderTemplate } from "@/lib/bench-template";
import { rankedCandidates } from "@/lib/citation";
import { rankingLines } from "@/lib/markdown-views";
import { loadSpecsUncached, specToBenchmark } from "@/lib/materialize/load";
import { stubPrometheus, type PromSample } from "@/test/prometheus-stub";
import type { Benchmark } from "@/types/benchmark";

const ANSWERING = "abstract-official";
const SILENT = "drpc";

const sample = (v: number): PromSample[] => [{ metric: {}, value: [Date.now() / 1000, String(v)] }];

stubPrometheus((query) => {
  if (query.includes("ok_rate_24h")) return query.includes(ANSWERING) ? sample(0.987) : [];
  if (query.includes("increase_24h")) return sample(query.includes(ANSWERING) ? 4000 : 3000);
  if (query.includes("rpc_latency_milliseconds")) return sample(120);
  return [];
});

async function loadBench(): Promise<Benchmark> {
  const spec = (await loadSpecsUncached()).find((s) => s.slug === "abstract-rpc");
  if (!spec) throw new Error("abstract-rpc spec missing");
  const bench = await specToBenchmark(spec);
  const results = bench.results.map((r) => (r.slug === SILENT ? { ...r, successRate: null } : r));
  return { ...bench, results };
}

const text = (html: string) => html.replace(/<[^>]*>/g, "").trim();

function staticSuccessCell(html: string, name: string): string {
  const row = html.split("<tr").find((r) => r.includes(`>${name}<`));
  if (!html.includes(">Success</th>") || !row) throw new Error(`${name} success cell missing`);
  return text("<" + row.split("<td").at(-1));
}

function ledgerReliabilityCells(html: string, name: string): [string, string] {
  const row = html.split("<tr").find((r) => r.includes(`>${name}<`));
  const cells = row?.split("<td") ?? [];
  const at = cells.findIndex((c) => /title="(No success|No failure|\d)/.test(c));
  if (at < 0 || at + 1 >= cells.length) throw new Error(`${name} success cell missing`);
  return [text("<" + cells[at]), text("<" + cells[at + 1])];
}

describe("missing success sample", () => {
  test("static ledger", async () => {
    const html = renderToStaticMarkup(<StaticLedger benchmark={await loadBench()} />);
    expect(staticSuccessCell(html, "dRPC")).toBe("—");
    expect(staticSuccessCell(html, "Abstract Foundation")).toBe("98.70% (n=4000)");
    const unranked = html.split(">Measured, not ranked")[1] ?? "";
    expect(unranked).toStartWith(": no success figure<");
    expect(unranked).toContain(">dRPC<");
  });

  test("static ledger, all three reasons together", async () => {
    const bench = await loadBench();
    const gated = bench.results.find((r) => r.successRate != null && r.slug !== ANSWERING);
    const results = bench.results.map((r) =>
      r === gated ? { ...r, unrankedLabel: "Provisional" } : r.slug === ANSWERING ? { ...r, successRate: 30 } : r,
    );
    const html = renderToStaticMarkup(<StaticLedger benchmark={{ ...bench, results }} />);
    expect(html).toContain(
      ">Measured, not ranked: sample below the ranking floor, success rate below the 50 % floor or no success figure<",
    );
  });

  test("static ledger, success floor alone", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.slug === SILENT ? { ...r, successRate: 30 } : r));
    const html = renderToStaticMarkup(<StaticLedger benchmark={{ ...bench, results }} />);
    expect(html).toContain(">Measured, not ranked: success rate below the 50 % floor<");
  });

  test("static ledger, declared reasons only", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT ? { ...r, successRate: 99, unrankedLabel: "On-chain DEX price" } : r,
    );
    const html = renderToStaticMarkup(<StaticLedger benchmark={{ ...bench, results }} />);
    expect(html).toContain(">Measured, not ranked<");
  });

  test("static ledger, sample reason alone", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT ? { ...r, successRate: 99, dataConfidence: "insufficient" as const } : r,
    );
    const html = renderToStaticMarkup(<StaticLedger benchmark={{ ...bench, results, expectedN: 1000 }} />);
    expect(html).toContain(">Measured, not ranked: sample below the ranking floor<");
  });

  test("interactive ledger", async () => {
    const html = renderToStaticMarkup(<LedgerTable benchmark={await loadBench()} />);
    expect(ledgerReliabilityCells(html, "dRPC")).toEqual(["—", "—"]);
    expect(ledgerReliabilityCells(html, "Abstract Foundation")).toEqual(["98.70%", "52"]);
  });

  test("chain headings", async () => {
    const bench = { ...(await loadBench()), category: "Blockchains" as const };
    const html = renderToStaticMarkup(<ChainHeadingsSummary benchmark={bench} />);
    const paragraph = (name: string) =>
      text(html.split("<article").find((a) => a.includes(name))?.split("<p")[1] ?? "");
    expect(paragraph("dRPC")).toContain("120");
    expect(paragraph("dRPC")).not.toContain("success rate");
    expect(paragraph("Abstract Foundation")).toContain("98.7% success rate");
  });

  test("text views", async () => {
    const loaded = await loadBench();
    const bench = { ...loaded, results: loaded.results.map((r) => ({ ...r, successRate: null })) };
    const line = rankingLines(bench, rankedCandidates(bench)).find((l) => l.includes("**dRPC**"));
    expect(line).toContain("success n/a");
    expect(renderTemplate("{{success:drpc}}", bench)).toBe("—");
  });

  test("public endpoints", async () => {
    const bench = await loadBench();
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: bench }));
    const row = html.split("<li").find((r) => r.includes(">dRPC<"))?.split("</li>")[0];
    expect(text("<li" + row)).toEndWith("— ▾, not eligible for the headline: no success figure");
    expect(row).toContain('title="Not eligible for the headline: no success figure"');
    expect(row).toContain('<span aria-hidden="true">—</span>');
    expect(text(html)).toContain(
      "; 1 of them has no success figure, so it is listed last and marked ▾ as not eligible for the headline.",
    );
  });

  test("public endpoints, two below the floor and one without a figure", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.endpoint && r.successRate != null ? { ...r, successRate: 30 } : r));
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...bench, results } }));
    expect(text(html)).toContain(
      "2 of them sit below the 50 % success floor and 1 has no success figure, so they are marked ▾ as not eligible for the headline.",
    );
    expect(html).toContain('title="Not eligible for the headline: below the 50 % success floor"');
  });

  test("public endpoints, no row measured", async () => {
    const loaded = await loadBench();
    const results = loaded.results.map((r) => ({ ...r, successRate: null }));
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...loaded, results } }));
    expect(html).not.toContain("▾");
    expect(text(html)).not.toContain("no success figure");
    expect(html).not.toContain("<span aria-hidden=\"true\">—</span>");
  });

  test("public endpoints, a single listed row below the floor", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      !r.endpoint ? r : { ...r, successRate: r.slug === ANSWERING ? 30 : 1 },
    );
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...bench, results } }));
    expect(text(html)).toContain(
      "The only no-key endpoint answering our probes today, with its current 24h median; it sits below the 50 % success floor, so it is marked ▾ as not eligible for the headline. Paste it into a wallet",
    );
  });

  test("public endpoints, none of them measured", async () => {
    const bench = await loadBench();
    const [a, b, c] = bench.results.filter((r) => r.endpoint);
    const results = [
      { ...a, successRate: null },
      { ...b, successRate: null },
      { ...c, endpoint: undefined, successRate: 99 },
    ];
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...bench, results } }));
    expect(text(html)).toContain("both have no success figure, so they are marked ▾ as not eligible for the headline.");
  });

  test("report table leaves the unmeasured row out", async () => {
    const bench = await loadBench();
    const actual = { ...(await import("@/data/benchmarks")) };
    mock.module("@/data/benchmarks", () => ({ ...actual, getBenchmark: async () => bench }));
    const { StatTable } = await import("@/components/reports/stat-table");
    const html = renderToStaticMarkup(await StatTable({ bench: "abstract-rpc" }));
    const row = text("<tr" + (html.split("<tr").find((r) => r.includes(">Abstract Foundation<")) ?? ""));
    expect(html).not.toContain(">dRPC<");
    expect(row).toEndWith("98.7%");
  });
});

afterAll(() => mock.restore());

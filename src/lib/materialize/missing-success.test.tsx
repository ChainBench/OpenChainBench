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
import type { Spec } from "@/lib/spec-schema";
import { stubPrometheus, type PromSample } from "@/test/prometheus-stub";
import type { Benchmark } from "@/types/benchmark";

const ANSWERING = "abstract-official";
const SILENT = "drpc";
const UNDECLARED = "thirdweb";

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
  const providers = spec.providers.map((p) =>
    p.slug === UNDECLARED && p.queries ? { ...p, queries: { ...p.queries, success: undefined } } : p,
  );
  return specToBenchmark({ ...spec, providers } as Spec);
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
  test("loader", async () => {
    const rate = (slug: string) => bench.results.find((r) => r.slug === slug)?.successRate;
    const bench = await loadBench();
    expect(rate(ANSWERING)).toBeCloseTo(98.7, 5);
    expect(rate(SILENT)).toBeNull();
    expect(rate(UNDECLARED)).toBe(100);
  });

  test("static ledger", async () => {
    const html = renderToStaticMarkup(<StaticLedger benchmark={await loadBench()} />);
    expect(staticSuccessCell(html, "dRPC")).toBe("—");
    expect(staticSuccessCell(html, "Abstract Foundation")).toBe("98.70% (n=4000)");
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
    const bench = await loadBench();
    const line = rankingLines(bench, rankedCandidates(bench)).find((l) => l.includes("**dRPC**"));
    expect(line).toContain("success n/a");
    expect(renderTemplate("{{success:drpc}}", bench)).toBe("—");
  });

  test("public endpoints", async () => {
    const bench = await loadBench();
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: bench }));
    const row = text(html.split("<li").find((r) => r.includes(">dRPC<")) ?? "");
    expect(row).toEndWith("—");
  });

  test("report table", async () => {
    const bench = await loadBench();
    const actual = { ...(await import("@/data/benchmarks")) };
    mock.module("@/data/benchmarks", () => ({ ...actual, getBenchmark: async () => bench }));
    const { StatTable } = await import("@/components/reports/stat-table");
    const html = renderToStaticMarkup(await StatTable({ bench: "abstract-rpc" }));
    const row = text(html.split("<tr").find((r) => r.includes(">dRPC<")) ?? "");
    expect(row).toEndWith("—");
    expect(row).not.toContain("100.0%");
  });
});

afterAll(() => mock.restore());

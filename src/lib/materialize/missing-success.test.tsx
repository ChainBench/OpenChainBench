import { afterAll, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ChainHeadingsSummary } from "@/components/chain-headings-summary";
import { DistributionChart } from "@/components/distribution-chart";
import { CountLeaderboard } from "@/components/count-leaderboard";
import { DonutChart } from "@/components/donut-chart";
import { TimeSeriesChart } from "@/components/time-series-chart";
import { RankedBarChart } from "@/components/ranked-bar-chart";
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
    expect(html).toContain(">Not ranked: On-chain DEX price<");
  });

  test("static ledger, declared rows after the measured ones", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT || r.slug === ANSWERING ? r : { ...r, unrankedLabel: "Pre-TGE" },
    );
    const html = renderToStaticMarkup(<StaticLedger benchmark={{ ...bench, results }} />);
    expect(html).toContain('<th scope="rowgroup"');
    const t = text(html);
    const measured = t.indexOf("Measured, not ranked: no success figure");
    const declared = t.indexOf("Not ranked: Pre-TGE");
    expect(measured).toBeGreaterThan(-1);
    expect(declared).toBeGreaterThan(measured);
    expect(t.indexOf("dRPC", measured)).toBeLessThan(declared);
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

  test("interactive ledger numbers only ranked rows", async () => {
    const bench = await loadBench();
    const low = bench.results.find((r) => r.successRate != null && r.slug !== ANSWERING)!.slug;
    const results = bench.results.map((r) =>
      r.slug === SILENT ? { ...r, ms: { ...r.ms, p50: 1 } } : r.slug === low ? { ...r, ms: { ...r.ms, p50: 2 }, successRate: 30 } : r,
    );
    const html = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results }} />);
    const row = (slug: string) => {
      const name = results.find((r) => r.slug === slug)!.name;
      return html.split("<tr").find((r) => r.includes(`>${name}<`)) ?? "";
    };
    const rank = (slug: string) => text("<" + row(slug).split("<td")[2]);
    expect(rank(ANSWERING)).toBe("01");
    expect(rank(SILENT)).toBe("—not ranked: no success figure; joins the ranking once its success rate is measured");
    expect(rank(low)).toBe("—not ranked: success rate below the 50 % floor; joins the ranking once its success rate reaches 50 %");
    expect(row(SILENT)).toContain(
      'title="Measured, not ranked: no success figure. The row joins the ranking once its success rate is measured."',
    );
    expect(row(low)).toContain(
      'title="Measured, not ranked: success rate below the 50 % floor. The row joins the ranking once its success rate reaches 50 %."',
    );
    expect(row(ANSWERING)).toContain("Embed badge");
    expect(row(SILENT)).not.toContain("Embed badge");
    const caption = html.indexOf(">Measured, not ranked: success rate below the 50 % floor or no success figure<");
    expect(html.indexOf(row(ANSWERING))).toBeLessThan(caption);
    expect(caption).toBeLessThan(html.indexOf(row(SILENT)));
    const top = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results }} topN={1} />);
    expect(top).toContain(`>${results.find((r) => r.slug === ANSWERING)!.name}<`);
    expect(top).not.toContain(`>${results.find((r) => r.slug === SILENT)!.name}<`);
  });

  test.each([
    ["ranked bars", RankedBarChart],
    ["distribution", DistributionChart],
  ])("%s number only the rows the headline may name", async (_, Chart) => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.slug === SILENT ? { ...r, ms: { ...r.ms, p50: 1 } } : r));
    const b = { ...bench, results };
    const all = renderToStaticMarkup(<Chart benchmark={b} />);
    const name = (slug: string) => `>${results.find((r) => r.slug === slug)!.name}<`;
    expect(all.indexOf(name(ANSWERING))).toBeLessThan(all.indexOf(name(SILENT)));
    expect(text(all)).toContain("Measured, not ranked: no success figure");
    expect(text(all)).not.toContain("#3");
    const top = renderToStaticMarkup(<Chart benchmark={b} topNControl={{ topN: 1, setTopN: () => {} }} />);
    expect(top).toContain(name(ANSWERING));
    expect(top).not.toContain(name(SILENT));
  });

  test("count leaderboard numbers only ranked rows", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.slug === SILENT ? { ...r, ms: { ...r.ms, p50: 1 } } : r));
    const t = text(renderToStaticMarkup(<CountLeaderboard benchmark={{ ...bench, results }} />));
    const silent = results.find((r) => r.slug === SILENT)!.name;
    const answering = results.find((r) => r.slug === ANSWERING)!.name;
    expect(t).toContain(`Measured, not ranked: no success figure—not ranked: no success figure${silent}`);
    expect(t).not.toContain(`01${silent}`);
    expect(t).toContain(`Leader120${answering}`);
    expect(t).toContain("Range120 → 1202");
    expect(t).toContain("Gap1.0×");
    const list = t.split("by product")[1] ?? "";
    expect(list.indexOf(answering)).toBeLessThan(list.indexOf(silent));
  });

  test("count leaderboard names no leader when no row is ranked", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) => ({ ...r, successRate: 30 }));
    const t = text(renderToStaticMarkup(<CountLeaderboard benchmark={{ ...bench, results }} />));
    expect(t).toContain("Leader-none rankedRange-Gap-RPC");
    expect(t).not.toContain("01");
  });

  test("count leaderboard sets declared rows under their own label", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT ? { ...r, ms: { ...r.ms, p50: 1 } } : r.slug === ANSWERING ? r : { ...r, unrankedLabel: "Not served" },
    );
    const t = text(renderToStaticMarkup(<CountLeaderboard benchmark={{ ...bench, results }} />));
    const served = results.find((r) => r.unrankedLabel)!.name;
    expect(t).toContain("Gap-");
    expect(t).toContain(`Not ranked: Not served—not ranked: Not served${served}`);
    expect(t.indexOf("Measured, not ranked: no success figure")).toBeLessThan(t.indexOf("Not ranked: Not served"));
    const alone = results.map((r) => (r.slug === SILENT ? { ...r, successRate: 99 } : r));
    expect(text(renderToStaticMarkup(<CountLeaderboard benchmark={{ ...bench, results: alone }} />))).toContain(
      `Not ranked: Not served—not ranked: Not served${served}`,
    );
  });

  test.each([
    ["donut", (b: Benchmark) => <DonutChart benchmark={b} topNControl={{ topN: 1, setTopN: () => {} }} />, "</svg>"],
    [
      "time series",
      (b: Benchmark) => (
        <TimeSeriesChart
          benchmark={b}
          seriesOverride={Object.fromEntries(b.results.map((r) => [r.slug, [r.ms.p50, r.ms.p50]]))}
          topNControl={{ topN: 1, setTopN: () => {} }}
        />
      ),
      "\u0000",
    ],
  ])("%s Top N keeps the rows the headline may name", async (_, chart, plotEnd) => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.slug === SILENT ? { ...r, ms: { ...r.ms, p50: 9999 } } : r));
    const plotted = renderToStaticMarkup(chart({ ...bench, results, higherIsBetter: true })).split(plotEnd)[0];
    expect(plotted).not.toContain(results.find((r) => r.slug === SILENT)!.name);
  });

  test("ranked bars on a panel subset keep the table's ranking", async () => {
    const bench = await loadBench();
    const subset = { ...bench, results: bench.results.filter((r) => r.slug === SILENT) };
    const html = renderToStaticMarkup(<RankedBarChart benchmark={subset} rankedFrom={bench} />);
    expect(text(html)).not.toContain("#1");
    expect(text(renderToStaticMarkup(<RankedBarChart benchmark={subset} />))).toContain("#1");
  });

  test("interactive ledger heading covers provisional rows", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT ? r : r.slug === ANSWERING ? r : { ...r, unrankedLabel: "Provisional" },
    );
    const html = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results }} />);
    expect(html).toContain(">Measured, not ranked: sample below the ranking floor or no success figure</span></th>");
    const group = html.split('scope="rowgroup"')[1]?.split("</tbody>")[0] ?? "";
    expect(group).toContain(">Provisional<");
    const provisional = html.split("<tr").find((r) => r.includes(">Provisional<")) ?? "";
    expect(provisional).toContain("Embed badge");
  });

  test("provisional rows alone carry no group heading", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === ANSWERING ? r : { ...r, unrankedLabel: "Provisional" },
    );
    const provisionalOnly = { ...bench, results };
    const ledger = renderToStaticMarkup(<LedgerTable benchmark={provisionalOnly} />);
    expect(ledger).toContain(">Provisional<");
    expect(ledger).not.toContain('scope="rowgroup"');
    const served = renderToStaticMarkup(<StaticLedger benchmark={provisionalOnly} />);
    expect(served).toContain(">dRPC<");
    expect(served).not.toContain('scope="rowgroup"');
  });

  test("interactive ledger, unavailable row keeps its pill", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT ? { ...r, availability: "unavailable" as const, ms: { ...r.ms, p50: 1 } } : r,
    );
    const html = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results }} />);
    const row = html.split("<tr").find((r) => r.includes(">dRPC<")) ?? "";
    expect(text("<" + row.split("<td")[2])).toBe("—");
    expect(row).toContain("Currently unavailable");
    expect(row).not.toContain("Not ranked");
    expect(html).toContain('scope="rowgroup"');
    expect(html).toContain(">Not ranked: currently unavailable</span></th>");
  });

  test("interactive ledger heads declared rows apart", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      r.slug === SILENT || r.slug === ANSWERING ? r : { ...r, unrankedLabel: "Not served" },
    );
    const html = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results }} />);
    const bodies = html.split("<tbody>");
    expect(bodies[2]).toContain(">Measured, not ranked: no success figure</span></th>");
    expect(bodies[3]).toContain(">Not ranked: Not served</span></th>");
    expect(bodies[3]).toContain(">Not served<");
    const declaredOnly = results.map((r) => (r.slug === SILENT ? { ...r, unrankedLabel: "RFQ or batch" } : r));
    const only = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results: declaredOnly }} />);
    expect(only).toContain(">Not ranked: RFQ or batch · Not served</span></th>");
    const dead = results.map((r) => (r.slug === SILENT ? { ...r, unrankedLabel: undefined, unresponsive: true } : r));
    const quiet = renderToStaticMarkup(<LedgerTable benchmark={{ ...bench, results: dead, ledgerReliability: false }} />);
    expect(quiet).toContain(">Not ranked: Not served · Unresponsive</span></th>");
    expect(quiet).not.toContain("Filling");
  });

  test("distribution rows name why they are not ranked", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.slug === ANSWERING || r.slug === SILENT ? r : { ...r, successRate: 2 }));
    const html = renderToStaticMarkup(<DistributionChart benchmark={{ ...bench, results }} />);
    expect(html).not.toContain(">Thirdweb<");
    expect(html).toContain('aria-label="dRPC: not ranked: no success figure, p50');
    expect(html).toContain('aria-label="Abstract Foundation: p50');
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
    expect(text("<li" + row)).toEndWith("— ▾, not ranked: no success figure");
    expect(row).toContain('title="Not ranked: no success figure"');
    expect(row).toContain('<span aria-hidden="true">—</span>');
    expect(text(html)).toContain(
      "; 1 of them has no success figure, so it is listed last and marked ▾ as not ranked.",
    );
  });

  test("public endpoints, below floor and no figure", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) => (r.endpoint && r.successRate != null ? { ...r, successRate: 30 } : r));
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...bench, results } }));
    expect(text(html)).toContain(
      "2 of them have a success rate below the 50 % floor and 1 has no success figure, so they are marked ▾ as not ranked.",
    );
    expect(html).toContain('title="Not ranked: success rate below the 50 % floor"');
  });

  test("public endpoints, no row measured", async () => {
    const loaded = await loadBench();
    const results = loaded.results.map((r) => ({ ...r, successRate: null }));
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...loaded, results } }));
    const row = html.split("<li").find((r) => r.includes(">dRPC<"))?.split("</li>")[0];
    expect(html).not.toContain("▾");
    expect(html).not.toContain("not ranked");
    expect(row).toContain('title="No success figure over the last 24 hours"');
    expect(text("<li" + row)).toEndWith("—no success figure");
  });

  test("public endpoints, a single listed row below the floor", async () => {
    const bench = await loadBench();
    const results = bench.results.map((r) =>
      !r.endpoint ? r : { ...r, successRate: r.slug === ANSWERING ? 30 : 1 },
    );
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...bench, results } }));
    expect(text(html)).toContain(
      "The only no-key endpoint answering our probes today, with its current 24h median; it has a success rate below the 50 % floor, so it is marked ▾ as not ranked. Paste it into a wallet",
    );
  });

  test("public endpoints, three reasons", async () => {
    const bench = await loadBench();
    const [a, b, c] = bench.results.filter((r) => r.endpoint);
    const results = [
      { ...a, successRate: 30 },
      { ...b, successRate: null },
      { ...c, successRate: 99, dataConfidence: "insufficient" as const },
    ];
    const html = renderToStaticMarkup(await PublicEndpointsSection({ benchmark: { ...bench, results, expectedN: 1000 } }));
    expect(text(html)).toContain(
      "; 1 of them has a sample below the ranking floor, 1 has a success rate below the 50 % floor and 1 has no success figure, so they are marked ▾ as not ranked.",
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
    expect(text(html)).toContain("both have no success figure, so they are marked ▾ as not ranked.");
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

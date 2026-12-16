import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BenchmarkGrid } from "@/components/benchmark-grid";
import type { HubPageCardData } from "@/components/hub-page-card";
import { toBenchmarkCardData } from "@/data/benchmarks";
import { perpFeesBoard } from "@/test/benchmark";

const highLeverage: HubPageCardData = {
  href: "/benchmarks/high-leverage",
  title: "500x and 1000x perps: cost and expected value",
  summary: "Gains, Nova, Papertrade, Aster Shield and moon.com on the same trade.",
  category: "Trading",
  venues: ["Gains", "Nova", "Papertrade", "Aster Shield", "moon.com"],
  kind: "High-leverage calculator",
};

describe("BenchmarkGrid", () => {
  test("lists a hub page first in its category section", () => {
    const bench = toBenchmarkCardData(perpFeesBoard());
    const html = renderToStaticMarkup(
      <BenchmarkGrid benchmarks={[bench]} pages={[highLeverage]} />,
    );

    const section = html.slice(html.lastIndexOf(">Trading</a>"));
    expect(section).toContain("2 benchmarks");
    const pageAt = section.indexOf('href="/benchmarks/high-leverage"');
    expect(pageAt).toBeGreaterThan(-1);
    expect(pageAt).toBeLessThan(section.indexOf(`href="/benchmarks/${bench.slug}"`));
  });

  test("keeps only the locked category's hub pages, ahead of its benchmarks", () => {
    const bench = toBenchmarkCardData(perpFeesBoard());
    const rpcPage = { ...highLeverage, href: "/benchmarks/rpc-page", category: "RPC" };
    const html = renderToStaticMarkup(
      <BenchmarkGrid
        benchmarks={[bench]}
        pages={[rpcPage, highLeverage]}
        lockedCategory="Trading"
      />,
    );

    expect(html).not.toContain('href="/benchmarks/rpc-page"');
    const pageAt = html.indexOf('href="/benchmarks/high-leverage"');
    expect(pageAt).toBeGreaterThan(-1);
    expect(pageAt).toBeLessThan(html.indexOf(`href="/benchmarks/${bench.slug}"`));
  });
});

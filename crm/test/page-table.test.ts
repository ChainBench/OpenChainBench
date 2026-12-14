import { describe, expect, test } from "bun:test";
import { pageTable, parsePageQuery } from "../lib/page-table";
import type { PageRow } from "../lib/traffic";

const row = (path: string, section: PageRow["section"], visitors: number, prevVisitors: number, pageviews = visitors): PageRow => ({ path, section, visitors, prevVisitors, pageviews });

const pages: PageRow[] = [
  row("/", "home", 127, 121, 182),
  row("/benchmarks/solana-rpc", "rpc", 17, 24),
  row("/benchmarks/base-rpc", "rpc", 0, 9),
  row("/benchmarks/aggregator-head-lag", "benchmarks", 42, 56, 1026),
  row("/benchmarks/cyber-rpc", "rpc", 14, 6),
];

const query = (sp: Record<string, string> = {}) => parsePageQuery(sp);

describe("pageTable", () => {
  test("pages with no visit are hidden and counted", () => {
    const t = pageTable(pages, query());
    expect(t.rows.map((p) => p.path)).toEqual(["/", "/benchmarks/aggregator-head-lag", "/benchmarks/solana-rpc", "/benchmarks/cyber-rpc"]);
    expect(t.hidden).toBe(1);
    expect(pageTable(pages, query({ all: "1" })).rows.map((p) => p.path)).toContain("/benchmarks/base-rpc");
  });

  test("section and path filters combine", () => {
    const t = pageTable(pages, query({ section: "rpc", q: "  SOLANA " }));
    expect(t.rows.map((p) => p.path)).toEqual(["/benchmarks/solana-rpc"]);
    expect(t.total).toBe(1);
  });

  test("sort by change, biggest gain first", () => {
    const t = pageTable(pages, query({ sort: "change", all: "1" }));
    expect(t.rows.map((p) => p.path)).toEqual(["/benchmarks/cyber-rpc", "/", "/benchmarks/solana-rpc", "/benchmarks/base-rpc", "/benchmarks/aggregator-head-lag"]);
  });

  test("a page past the end shows the last page", () => {
    const t = pageTable(pages, query({ p: "9" }), 3);
    expect(t).toMatchObject({ page: 2, pageCount: 2, from: 4, total: 4 });
    expect(t.rows.map((p) => p.path)).toEqual(["/benchmarks/cyber-rpc"]);
  });

  test("unknown section or sort falls back to defaults", () => {
    expect(query({ section: "constructor", sort: "path" })).toEqual({ q: "", section: null, sort: "visitors", all: false, page: 1 });
  });

  test("a repeated parameter is ignored instead of crashing", () => {
    expect(parsePageQuery({ q: ["sol", "eth"], section: ["rpc", "x"], p: ["2", "3"] })).toEqual({ q: "", section: null, sort: "visitors", all: false, page: 1 });
  });
});

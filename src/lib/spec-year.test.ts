import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { renderTemplate } from "@/lib/bench-template";
import type { Benchmark } from "@/types/benchmark";

// A bench title typed "… 2026" read as last year's page from 1 January
// 2027 on (72 seo_titles did). The freshness tag is {{year}}, resolved at
// render; `title` is not templated, so it carries no year at all. Dated
// facts in the body ("since 10 November 2026") are untouched.
describe("bench year labels", () => {
  test("no seo_title or title carries a typed year", () => {
    const dir = path.join(process.cwd(), "benchmarks");
    const stale: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
      for (const line of readFileSync(path.join(dir, f), "utf8").split("\n")) {
        if (/^(seo_title|title):/.test(line) && /(?<![\d\-/.])20\d\d(?![\-\d/])/.test(line)) {
          stale.push(`${f}: ${line.trim()}`);
        }
      }
    }
    expect(stale).toEqual([]);
  });

  test("{{year}} renders to the current UTC year", () => {
    const b = { results: [] } as unknown as Benchmark;
    expect(renderTemplate("Cheapest cross-chain bridge {{year}}", b)).toBe(
      `Cheapest cross-chain bridge ${new Date().getUTCFullYear()}`,
    );
  });
});

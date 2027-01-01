import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { renderTemplate } from "@/lib/bench-template";
import { typedYearLabel } from "@/lib/year-labels";
import type { Benchmark } from "@/types/benchmark";

// A bench title typed "… 2026" read as last year's page from 1 January
// 2027 on (72 seo_titles did). The freshness tag is {{year}}, resolved at
// render; `title` is not templated, so it carries no year at all. Dated
// facts ("since 10 November 2026", "in October 2025") are untouched.
type SpecLabels = {
  title?: string;
  seo_title?: string;
  seo_description?: string;
  subtitle?: string;
  faq?: { q?: string }[];
};

describe("bench year labels", () => {
  test("no label field of a bench carries a typed year", () => {
    const dir = path.join(process.cwd(), "benchmarks");
    const stale: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
      const s = yaml.load(readFileSync(path.join(dir, f), "utf8")) as SpecLabels | null;
      if (!s) continue;
      const fields: [string, string | undefined][] = [
        ["title", s.title],
        ["seo_title", s.seo_title],
        ["seo_description", s.seo_description],
        ["subtitle", s.subtitle],
        ...(s.faq ?? []).map((x, i) => [`faq[${i}].q`, x.q] as [string, string | undefined]),
      ];
      for (const [k, v] of fields) if (typeof v === "string" && typedYearLabel(v)) stale.push(`${f} ${k}: ${v}`);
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

describe("draft placeholder year", () => {
  // With no stored data a bench renders from its editorial alone, and
  // /rss.xml and the page title read seoTitle as it is.
  test("no draft placeholder leaves {{year}} unresolved", async () => {
    const { draftPlaceholderForSpec, loadSpecsUncached } = await import("@/lib/materialize/load");
    const leaks: string[] = [];
    for (const spec of await loadSpecsUncached()) {
      const d = draftPlaceholderForSpec(spec);
      const texts = [d.seoTitle, d.seoDescription, d.title, d.subtitle, ...(d.faq ?? []).map((x) => x.q)];
      if (texts.some((t) => typeof t === "string" && /\{\{\s*year\s*\}\}/i.test(t))) leaks.push(spec.slug);
    }
    expect(leaks).toEqual([]);
  });
});

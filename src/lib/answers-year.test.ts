import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { loadAllAnswers, resolveYearToken } from "@/lib/answers";
import { typedYearLabel } from "@/lib/year-labels";

describe("answer year token", () => {
  test("{{year}} becomes the render year and nothing else moves", () => {
    const now = new Date(Date.UTC(2027, 0, 1, 0, 0, 1));
    expect(resolveYearToken('question: "Which bridge is cheapest in {{year}}?"', now)).toBe(
      'question: "Which bridge is cheapest in 2027?"',
    );
    expect(resolveYearToken("{{ year }} and {{best_name}} at {{p50:x}}", now)).toBe(
      "2027 and {{best_name}} at {{p50:x}}",
    );
    expect(resolveYearToken("launched December 3, 2025", now)).toBe("launched December 3, 2025");
  });

  // A title typed with the year goes stale on 1 January. Dated facts
  // ("launched December 2025", "as of July 2026") are fine; a year used as
  // the freshness tag of the question, the <title>, the description or a
  // FAQ question is not.
  test("no label field of an answer carries a typed year", () => {
    const dir = path.join(process.cwd(), "answers");
    const stale: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
      const a = yaml.load(readFileSync(path.join(dir, f), "utf8")) as {
        question?: string;
        seo_title?: string;
        seo_description?: string;
        faq?: { q?: string }[];
      } | null;
      if (!a) continue;
      const fields: [string, string | undefined][] = [
        ["question", a.question],
        ["seo_title", a.seo_title],
        ["seo_description", a.seo_description],
        ...(a.faq ?? []).map((x, i) => [`faq[${i}].q`, x.q] as [string, string | undefined]),
      ];
      for (const [k, v] of fields) if (typeof v === "string" && typedYearLabel(v)) stale.push(`${f} ${k}: ${v}`);
    }
    expect(stale).toEqual([]);
  });

  // The H1, JSON-LD, llms.txt, MCP and OG image read the loaded answer
  // raw: if the loader stopped resolving the token, they would print it.
  test("a loaded answer carries no unresolved {{year}}", async () => {
    const answers = await loadAllAnswers();
    const leaks: string[] = [];
    for (const a of answers) {
      const texts = [a.question, a.seo_title, a.seo_description, a.intro, ...(a.faq ?? []).map((x) => x.q)];
      if (texts.some((t) => typeof t === "string" && /\{\{\s*year\s*\}\}/i.test(t))) leaks.push(a.slug);
    }
    expect(answers.length).toBeGreaterThan(0);
    expect(leaks).toEqual([]);
  });
});

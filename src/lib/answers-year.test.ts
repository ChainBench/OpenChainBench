import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { resolveYearToken } from "@/lib/answers";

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
  // the freshness tag of the question or the <title> is not.
  test("no answer question or seo_title carries a typed year", () => {
    const dir = path.join(process.cwd(), "answers");
    const stale: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".yml"))) {
      for (const line of readFileSync(path.join(dir, f), "utf8").split("\n")) {
        if (/^(question|seo_title):/.test(line) && /(?<![\d\-/.])20\d\d(?![\-\d/])/.test(line)) {
          stale.push(`${f}: ${line.trim()}`);
        }
      }
    }
    expect(stale).toEqual([]);
  });
});

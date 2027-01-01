import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { typedYearLabel } from "@/lib/year-labels";

// Hub titles and OG alt text are code, not specs: a year typed into a
// `title:` of pageMetadata/generateMetadata or an `export const alt` froze
// the page at the build year. They follow getUTCFullYear inside
// generateMetadata, or carry no year.
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?)$/.test(n) && !n.includes(".test.") ? [p] : [];
  });
}

describe("hub year labels", () => {
  test("no typed year in a page title or an OG alt", () => {
    const stale: string[] = [];
    for (const f of files(path.join(process.cwd(), "src/app"))) {
      for (const line of readFileSync(f, "utf8").split("\n")) {
        const m = line.match(/^\s*(?:export const alt\s*=|title:)\s*(["'`])(.*)\1/);
        if (m && typedYearLabel(m[2])) stale.push(`${path.relative(process.cwd(), f)}: ${line.trim()}`);
      }
    }
    expect(stale).toEqual([]);
  });
});

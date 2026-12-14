import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const APP = join(import.meta.dir, "..", "app");

/** Every page.tsx under a dynamic segment, as a route path. */
function dynamicPageRoutes(dir = APP, rel = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (!statSync(full).isDirectory()) continue;
    if (entry === "api") continue; // not indexable surfaces
    const childRel = `${rel}/${entry}`;
    if (readdirSync(full).includes("page.tsx") && childRel.includes("[")) {
      out.push(childRel);
    }
    out.push(...dynamicPageRoutes(full, childRel));
  }
  return out;
}

describe("a route that accepts any value is not indexable", () => {
  test("every dynamic page route validates against a closed set", () => {
    // The guard is not "declare noindex everywhere": benchmarks, products and
    // the rest are indexable on purpose and 404 on anything they do not know.
    // What this pins is that the inventory has not grown a second free-form
    // route without someone deciding what it does about indexing.
    const routes = dynamicPageRoutes().sort();
    for (const route of routes) {
      const src = readFileSync(join(APP, route, "page.tsx"), "utf8");
      const closed =
        /notFound\(\)/.test(src) ||
        /robots:\s*\{\s*index:\s*false/.test(src) ||
        /generateStaticParams/.test(src);
      expect(
        closed,
        `${route} neither 404s on unknown input, pins static params, nor declares noindex`,
      ).toBe(true);
    }
  });
});

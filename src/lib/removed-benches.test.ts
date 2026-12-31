import { describe, expect, test } from "bun:test";
import { loadSpecsUncached } from "@/lib/materialize/load";
import { DEV_ONLY_PROVIDERS, withoutDevOnlyProviders } from "@/lib/removed-benches";
import type { Spec } from "@/lib/spec-schema";

const productionView = `
  const { loadSpecsUncached } = await import("@/lib/materialize/load");
  const { stagingBlobSig } = await import("@/lib/removed-benches");
  const specs = await loadSpecsUncached();
  const out = specs.map(({ slug, providers }) => ({
    slug,
    providers: providers.map((p) => p.slug),
    stagingRead: stagingBlobSig(slug, ""),
  }));
  console.log(JSON.stringify(out));
`;

type ProductionView = { slug: string; providers: string[]; stagingRead: string | null };

describe("dev-only providers on production", () => {
  test("they are hidden, Variational is served and no staging blob is read", async () => {
    const run = Bun.spawnSync([process.execPath, "-e", productionView], {
      env: { ...process.env, VERCEL_ENV: "production" },
      cwd: process.cwd(),
    });
    expect(run.exitCode).toBe(0);
    const views: ProductionView[] = JSON.parse(run.stdout.toString());
    const served = new Map(views.map((view) => [view.slug, view.providers]));

    const specs = await loadSpecsUncached();
    for (const [slug, hidden] of DEV_ONLY_PROVIDERS) {
      const declared = specs.find((s) => s.slug === slug)?.providers.map((p) => p.slug) ?? [];
      expect(declared.some((p) => hidden.has(p))).toBe(true);
      expect(served.get(slug)).toEqual(declared.filter((p) => !hidden.has(p)));
    }
    expect(served.get("perp-fees")).toContain("variational");
    expect(views.filter((view) => view.stagingRead !== null)).toEqual([]);
  });
});

describe("withoutDevOnlyProviders", () => {
  test("drops a hidden provider's row, note and footnote", () => {
    const spec = {
      slug: "evm-quote-latency",
      providers: [{ slug: "lcx" }, { slug: "kyberswap" }],
      provider_notes: { lcx: "note", kyberswap: "note" },
      provider_footnotes: { lcx: "footnote", kyberswap: "footnote" },
    } as unknown as Spec;

    const shown = withoutDevOnlyProviders(spec);

    expect(shown.providers.map((p) => p.slug)).toEqual(["kyberswap"]);
    expect(Object.keys(shown.provider_notes ?? {})).toEqual(["kyberswap"]);
    expect(Object.keys(shown.provider_footnotes ?? {})).toEqual(["kyberswap"]);
  });
});

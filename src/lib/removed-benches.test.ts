import { describe, expect, test } from "bun:test";
import { loadSpecsUncached } from "@/lib/materialize/load";
import { DEV_ONLY_PROVIDERS, withoutDevOnlyProviders } from "@/lib/removed-benches";
import type { Spec } from "@/lib/spec-schema";

const productionView = `
  const { loadSpecsUncached } = await import("@/lib/materialize/load");
  const { DEV_ONLY_PROVIDERS, stagingBlobSig } = await import("@/lib/removed-benches");
  const specs = await loadSpecsUncached();
  const out = [...DEV_ONLY_PROVIDERS.keys()].map((slug) => {
    const spec = specs.find((s) => s.slug === slug);
    return {
      slug,
      providers: spec?.providers.map((p) => p.slug) ?? [],
      footnotes: Object.keys(spec?.provider_footnotes ?? {}),
      notes: Object.keys(spec?.provider_notes ?? {}),
      stagingRead: stagingBlobSig(slug, ""),
    };
  });
  console.log(JSON.stringify(out));
`;

describe("dev-only providers on production", () => {
  test("the spec loses them and no staging blob is read", async () => {
    const specs = await loadSpecsUncached();
    for (const [slug, hidden] of DEV_ONLY_PROVIDERS) {
      const spec = specs.find((s) => s.slug === slug);
      expect(spec?.providers.some((p) => hidden.has(p.slug))).toBe(true);
    }

    const run = Bun.spawnSync([process.execPath, "-e", productionView], {
      env: { ...process.env, VERCEL_ENV: "production" },
      cwd: process.cwd(),
    });
    expect(run.exitCode).toBe(0);
    const views = JSON.parse(run.stdout.toString()) as {
      slug: string;
      providers: string[];
      footnotes: string[];
      notes: string[];
      stagingRead: string | null;
    }[];

    expect(views).toHaveLength(DEV_ONLY_PROVIDERS.size);
    for (const view of views) {
      const hidden = [...(DEV_ONLY_PROVIDERS.get(view.slug) ?? [])];
      expect(view.providers.length).toBeGreaterThan(0);
      for (const field of [view.providers, view.footnotes, view.notes]) {
        expect(field.filter((slug) => hidden.includes(slug))).toEqual([]);
      }
      expect(view.stagingRead).toBeNull();
    }
  });
});

describe("withoutDevOnlyProviders", () => {
  test("drops a hidden provider's row, note and footnote", () => {
    const spec = {
      slug: "perp-fees",
      providers: [{ slug: "variational" }, { slug: "lighter" }],
      provider_notes: { variational: "note", lighter: "note" },
      provider_footnotes: { variational: "footnote", lighter: "footnote" },
    } as unknown as Spec;

    const shown = withoutDevOnlyProviders(spec);

    expect(shown.providers.map((p) => p.slug)).toEqual(["lighter"]);
    expect(Object.keys(shown.provider_notes ?? {})).toEqual(["lighter"]);
    expect(Object.keys(shown.provider_footnotes ?? {})).toEqual(["lighter"]);
  });
});

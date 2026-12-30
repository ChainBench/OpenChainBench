import { describe, expect, test } from "bun:test";
import { loadSpecsUncached } from "@/lib/materialize/load";
import { DEV_ONLY_PROVIDERS, withoutDevOnlyProviders } from "@/lib/removed-benches";
import type { Spec } from "@/lib/spec-schema";

const productionView = `
  const { loadSpecsUncached } = await import("@/lib/materialize/load");
  const { stagingBlobSig } = await import("@/lib/removed-benches");
  const specs = await loadSpecsUncached();
  const out = ["evm-quote-latency", "evm-quote-output", "perp-fees"].map((slug) => {
    const spec = specs.find((s) => s.slug === slug);
    return {
      slug,
      providers: spec?.providers.map((p) => p.slug) ?? [],
      stagingRead: stagingBlobSig(slug, ""),
    };
  });
  console.log(JSON.stringify(out));
`;

describe("dev-only providers on production", () => {
  test("LCX is hidden, Variational is served and no staging blob is read", async () => {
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
      stagingRead: string | null;
    }[];

    const [latency, output, perpFees] = views;
    for (const board of [latency, output]) {
      expect(board.providers).toContain("kyberswap");
      expect(board.providers).not.toContain("lcx");
    }
    expect(perpFees.providers).toContain("variational");
    expect(views.map((view) => view.stagingRead)).toEqual([null, null, null]);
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

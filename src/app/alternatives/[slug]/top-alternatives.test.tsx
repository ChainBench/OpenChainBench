import { afterAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const board = perpFeesBoard({
  slug: "rpc-cost",
  results: [
    { ...perpFeesRow("alchemy", undefined, 1), availability: "live" },
    { ...perpFeesRow("flaky", undefined, 0.5), availability: "live", successRate: 40 },
    { ...perpFeesRow("calm", undefined, 4), availability: "live" },
    { ...perpFeesRow("steady", undefined, 3), availability: "live" },
  ],
});

mock.module("next/cache", () => ({
  unstable_cache: <T,>(fn: T) => fn,
}));
const actualSpec = { ...(await import("@/lib/spec")) };
mock.module("@/lib/spec", () => ({
  ...actualSpec,
  loadBenchmark: async (slug: string) => (slug === "rpc-cost" ? board : actualSpec.loadBenchmark(slug)),
}));
afterAll(() => mock.restore());

const { default: AlternativePage } = await import("./page");

test("alternative cards rank only rows the headline may name", async () => {
  const html = renderToStaticMarkup(await AlternativePage({ params: Promise.resolve({ slug: "alchemy" }) }));
  const cards = html.split("<ol class=\"mt-4 grid")[1]?.split("</ol>")[0] ?? "";
  expect(cards.indexOf(">steady<")).toBeGreaterThan(-1);
  expect(cards.indexOf(">steady<")).toBeLessThan(cards.indexOf(">calm<"));
  expect(cards).not.toContain(">flaky<");
  expect(html.replace(/<[^>]*>/g, "")).toContain("Best0.010 %");
});

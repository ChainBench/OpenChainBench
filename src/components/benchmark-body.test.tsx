import { afterAll, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const navigation = { ...(await import("next/navigation")) };
mock.module("next/navigation", () => ({
  ...navigation,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace() {}, push() {} }),
  usePathname: () => "/benchmarks/rpc-cost",
}));
afterAll(() => mock.restore());

const { BenchmarkBody } = await import("./benchmark-body");

test("summary strip counts ranked rows only", () => {
  const bench = {
    ...perpFeesBoard({
      slug: "rpc-cost",
      results: [
        { ...perpFeesRow("fast", undefined, 20), availability: "live" as const, successRate: 30 },
        { ...perpFeesRow("steady", undefined, 100), availability: "live" as const, successRate: 99 },
        { ...perpFeesRow("calm", undefined, 150), availability: "live" as const, successRate: 99 },
        { ...perpFeesRow("idle", undefined, 0), availability: "live" as const, successRate: 99 },
      ],
    }),
    unit: "ms" as const,
  };
  const html = renderToStaticMarkup(<BenchmarkBody variants={{ all: bench }} chainOptions={[]} regionOptions={[]} initialChain={null} initialRegion={null} />);
  const t = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  expect(t.slice(t.indexOf("Best"), t.indexOf("p99 spread"))).toBe("Best 100 ms of 2 ranked providers Median 150 ms Worst 150 ms ");
});

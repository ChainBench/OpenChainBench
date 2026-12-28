import { afterAll, expect, mock, test } from "bun:test";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const board = perpFeesBoard({
  results: [perpFeesRow("lighter", "dex", 1), perpFeesRow("hyperliquid", "dex", 5)],
});

const actualData = { ...(await import("@/data/benchmarks")) };
mock.module("@/data/benchmarks", () => ({
  ...actualData,
  getBenchmark: async () => board,
}));
afterAll(() => mock.restore());

const { GET } = await import("./route");

async function card(theme: "light" | "dark"): Promise<Buffer> {
  const res = await GET(
    new Request(`http://localhost/share-card?template=leaderboard&theme=${theme}`),
    { params: Promise.resolve({ slug: "perp-fees" }) },
  );
  expect(res.status).toBe(200);
  return Buffer.from(await res.arrayBuffer());
}

test("cards rendered at the same time keep their own theme", async () => {
  const light = await card("light");
  const dark = await card("dark");
  expect(light.equals(dark)).toBe(false);

  const [lightTogether, darkTogether] = await Promise.all([card("light"), card("dark")]);

  expect(lightTogether.equals(light)).toBe(true);
  expect(darkTogether.equals(dark)).toBe(true);
});

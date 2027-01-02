import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import * as providers from "@/lib/providers";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";

const realProviders = { ...providers };
const bench = perpFeesBoard({ slug: "network-fees", unit: "usd", zeroIsAValue: true });

function profile(slug: string, p50: number, zeroIsAValue: boolean) {
  const result = { ...perpFeesRow(slug, undefined, p50), availability: "live" as const };
  return { slug, name: slug, appearances: [{ benchmark: bench, result, zeroIsAValue }] };
}

let zeroIsAValue = true;

beforeEach(() => {
  mock.module("@/lib/providers", () => ({
    ...realProviders,
    getProvider: async (slug: string) => profile(slug, slug === "nano" ? 0 : 0.0003, zeroIsAValue),
  }));
});

afterEach(() => {
  mock.module("@/lib/providers", () => realProviders);
});

test.each([
  [true, "a", 0],
  [false, "b", null],
])("a $0 fee against $0.0003, zero as a value: %p", async (flag, winner, aValue) => {
  zeroIsAValue = flag;
  const { GET } = await import("@/app/api/compare/[a]/[b]/route");
  const req = new Request("https://example.test/api/compare/nano/solana");
  const res = await GET(req as unknown as Parameters<typeof GET>[0], {
    params: Promise.resolve({ a: "nano", b: "solana" }),
  });
  const { shared } = await res.json();

  expect(shared[0]).toMatchObject({ winner, aValue, bValue: 0.0003 });
});

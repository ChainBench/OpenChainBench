import { mock } from "bun:test";
import * as benchmarks from "@/data/benchmarks";
import * as benchBlob from "@/lib/bench-blob";
import type { BenchmarkFilters } from "@/lib/materialize/load";
import type { Benchmark } from "@/types/benchmark";

const realBenchmarks = { ...benchmarks };
const realBenchBlob = { ...benchBlob };

export function mockSeriesSources(
  board: (filters: BenchmarkFilters) => Benchmark | undefined,
  storedView: (sig: string) => { bench: Benchmark } | null,
): void {
  mock.module("@/data/benchmarks", () => ({
    ...realBenchmarks,
    getBenchmark: async (_slug: string, filters: BenchmarkFilters = {}) => board(filters),
  }));
  mock.module("next/cache", () => ({
    unstable_cache: <T,>(fn: T) => fn,
  }));
  mock.module("@/lib/bench-blob", () => ({
    ...realBenchBlob,
    loadSnapshotViewFromBlob: async (_slug: string, sig: string) => storedView(sig),
  }));
}

export async function callSeries(slug: string, query: string): Promise<Response> {
  const mod = await import("@/app/api/series/[slug]/route");
  const req = new Request(`https://example.test/api/series/${slug}?${query}`);
  return mod.GET(req as unknown as Parameters<typeof mod.GET>[0], {
    params: Promise.resolve({ slug }),
  });
}

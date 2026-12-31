import { afterAll, beforeEach, expect, mock, setSystemTime, test } from "bun:test";

const MINUTE_MS = 60_000;
const START = Date.parse("2026-12-10T12:00:00Z");
let entries = new Map<string, unknown>();
let storing = true;

mock.module("next/cache", () => ({
  unstable_cache: <T,>(load: () => Promise<T>, key: string[]) => async () => {
    if (!storing) return load();
    const id = key.join();
    if (!entries.has(id)) entries.set(id, await load());
    return entries.get(id);
  },
}));
const SEPARATE_INSTANCE = "@/lib/bounded-cache?test";
const { boundedCache }: typeof import("@/lib/bounded-cache") = await import(SEPARATE_INSTANCE);

beforeEach(() => {
  entries = new Map();
  setSystemTime(new Date(START));
});
afterAll(() => {
  storing = false;
  setSystemTime();
});

test("an entry missing three refreshes is loaded again", async () => {
  let source = "old";
  const read = boundedCache(async () => source, ["list"], { revalidate: 300 });
  expect(await read()).toBe("old");
  source = "new";
  setSystemTime(new Date(START + 15 * MINUTE_MS));
  expect(await read()).toBe("old");
  setSystemTime(new Date(START + 15 * MINUTE_MS + 1));
  expect(await read()).toBe("new");
});

test("an outage reaches the caller once the entry is too old", async () => {
  let down = false;
  const load = async () => {
    if (down) throw new Error("source down");
    return "old";
  };
  const read = boundedCache(load, ["list"], { revalidate: 300 });
  await read();
  down = true;
  expect(await read()).toBe("old");
  setSystemTime(new Date(START + 16 * MINUTE_MS));
  await expect(read()).rejects.toThrow("source down");
});

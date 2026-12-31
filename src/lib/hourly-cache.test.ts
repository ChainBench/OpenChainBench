import { afterAll, beforeEach, expect, mock, setSystemTime, test } from "bun:test";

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
const SEPARATE_INSTANCE = "@/lib/hourly-cache?test";
const { hourlyCache }: typeof import("@/lib/hourly-cache") = await import(SEPARATE_INSTANCE);

beforeEach(() => {
  entries = new Map();
  setSystemTime(new Date("2026-12-10T12:00:00Z"));
});
afterAll(() => {
  storing = false;
  setSystemTime();
});

test("an entry is shared for its hour and loaded again in the next", async () => {
  let source = "old";
  const read = hourlyCache(async () => source, ["list"], { revalidate: 300 });
  expect(await read()).toBe("old");
  source = "new";
  setSystemTime(new Date("2026-12-10T12:59:59Z"));
  expect(await read()).toBe("old");
  setSystemTime(new Date("2026-12-10T13:00:00Z"));
  expect(await read()).toBe("new");
});

test("an outage reaches the caller in the next hour", async () => {
  let down = false;
  const load = async () => {
    if (down) throw new Error("source down");
    return "old";
  };
  const read = hourlyCache(load, ["list"], { revalidate: 300 });
  await read();
  down = true;
  expect(await read()).toBe("old");
  setSystemTime(new Date("2026-12-10T13:00:00Z"));
  await expect(read()).rejects.toThrow("source down");
});

import {
  afterAll,
  beforeAll,
  expect,
  type Mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "ocb-crm-refresh-"));
const previousDir = process.env.SNAPSHOT_DIR;
const separateInstance = "../lib/snapshot.ts?refresh-test";
let store: typeof import("@/lib/snapshot");
let github: () => Response;
let fetched: Mock<typeof fetch>;
let quiet: Mock<typeof console.log>[];

beforeAll(async () => {
  process.env.SNAPSHOT_DIR = dir;
  store = await import(separateInstance);
  fetched = spyOn(globalThis, "fetch").mockImplementation(Object.assign(
    async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : input);
      return url.hostname === "api.github.com"
        ? github()
        : new Response("", { status: 503 });
    },
    { preconnect: () => undefined },
  ));
  quiet = [spyOn(console, "log"), spyOn(console, "warn")];
  for (const spy of quiet) spy.mockImplementation(() => undefined);
});
afterAll(() => {
  setSystemTime();
  for (const spy of [fetched, ...quiet]) spy.mockRestore();
  if (previousDir === undefined) delete process.env.SNAPSHOT_DIR;
  else process.env.SNAPSHOT_DIR = previousDir;
  rmSync(dir, { recursive: true });
});

test("a failed GitHub refresh keeps the list and its date", async () => {
  const loadedAt = "2026-12-17T12:00:00.000Z";
  const pullRequests = [
    { login: "ana", openedAt: "2026-12-01T12:00:00Z", state: "open" as const },
  ];
  setSystemTime(new Date(loadedAt));
  github = () => Response.json({
    total_count: 1,
    incomplete_results: false,
    items: [{
      state: "open",
      created_at: "2026-12-01T12:00:00Z",
      pull_request: { merged_at: null },
      user: { login: "ana", type: "User" },
    }],
  });
  await store.refreshSnapshot("test");
  expect(await store.readSnapshot()).toMatchObject({
    pullRequests,
    status: { github: { at: loadedAt, error: null } },
  });

  setSystemTime(new Date("2026-12-25T12:00:00Z"));
  github = () => new Response("", { status: 403 });
  await store.refreshSnapshot("test");
  expect(await store.readSnapshot()).toMatchObject({
    refreshedAt: "2026-12-25T12:00:00.000Z",
    pullRequests,
    status: {
      github: { at: loadedAt, error: "GitHub search answered 403" },
    },
  });
});

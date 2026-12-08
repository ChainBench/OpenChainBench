import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { writeCohortSnapshot } from "@/lib/cohort-snapshot";

mock.module("next/cache", () => ({
  unstable_cache: <T>(fn: T) => fn,
}));
const { fetchPerpOiSkew, fetchPerpOiSkewFresh, PERP_OI_SKEW_KEY } =
  await import("@/lib/perp-oi-skew");

const NOW = new Date("2026-12-08T12:41:10Z");
const frame = readFileSync(
  path.resolve(__dirname, "perp-screens/testdata/oi-skew-frame.json"),
  "utf8",
);
const ENV = [
  "COHORT_KV_REST_API_URL",
  "COHORT_KV_REST_API_TOKEN",
  "PERP_MARKETS_SNAPSHOT_URL",
] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

const store = new Map<string, string>();
let server: ReturnType<typeof Bun.serve>;

async function redis(req: Request): Promise<Response> {
  const [cmd, key, value] = (await req.json()) as string[];
  if (cmd === "SET") store.set(key, value);
  return Response.json({
    result: cmd === "GET" ? (store.get(key) ?? null) : "OK",
  });
}

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (new URL(req.url).pathname === "/snapshot.json") {
        return new Response(frame);
      }
      return redis(req);
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  process.env.COHORT_KV_REST_API_URL = base;
  process.env.COHORT_KV_REST_API_TOKEN = "worker";
  process.env.PERP_MARKETS_SNAPSHOT_URL = `${base}/snapshot.json`;
});

afterAll(() => {
  server.stop(true);
  mock.restore();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

beforeEach(() => {
  store.clear();
});

describe("perp-oi-skew from worker to page", () => {
  test("the blob the worker writes is the screen the page reads", async () => {
    const screen = await fetchPerpOiSkewFresh(NOW);
    await writeCohortSnapshot(PERP_OI_SKEW_KEY, screen);

    const read = await fetchPerpOiSkew();

    expect(read).toEqual({ state: "ready", screen });
    expect(screen.rows[0]).toMatchObject({ venue: "jupiter", symbol: "SOL" });
  });

  test("no blob yet: the page is warming up", async () => {
    expect(await fetchPerpOiSkew()).toEqual({ state: "warming" });
  });

  test("a blob off the schema: an error state, logged", async () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    await writeCohortSnapshot(PERP_OI_SKEW_KEY, { rows: "none" });

    const read = await fetchPerpOiSkew();

    expect(read).toEqual({ state: "error" });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged.mock.calls[0][1]).toMatchObject({ code: "decode" });
    logged.mockRestore();
  });
});

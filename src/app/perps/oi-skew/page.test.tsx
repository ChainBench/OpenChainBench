import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { writeCohortSnapshot } from "@/lib/cohort-snapshot";
import type { OiSkewScreen } from "@/lib/perp-screens/oi-skew";

mock.module("next/cache", () => ({
  unstable_cache: <T,>(fn: T) => fn,
}));
const { PERP_OI_SKEW_KEY } = await import("@/lib/perp-oi-skew");
const { default: PerpOiSkewPage } = await import("./page");

const ENV = ["COHORT_KV_REST_API_URL", "COHORT_KV_REST_API_TOKEN"] as const;
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
const store = new Map<string, string>();
let server: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const [cmd, key, value] = (await req.json()) as string[];
      if (cmd === "SET") store.set(key, value);
      return Response.json({
        result: cmd === "GET" ? (store.get(key) ?? null) : "OK",
      });
    },
  });
  process.env.COHORT_KV_REST_API_URL = `http://127.0.0.1:${server.port}`;
  process.env.COHORT_KV_REST_API_TOKEN = "worker";
});

afterAll(() => {
  server.stop(true);
  mock.restore();
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

beforeEach(() => store.clear());

function emptyScreen(thinMarkets: number, gmxStale: boolean): OiSkewScreen {
  const asOf = new Date().toISOString();
  return {
    snapshotAt: asOf,
    minSideUsd: 100_000,
    thinMarkets,
    venues: [
      { venue: "gmx", kind: "dex", stale: gmxStale, asOf },
      { venue: "binance", kind: "cex", stale: false, asOf },
    ],
    rows: [],
    fundingBySymbol: [],
  };
}

async function pageText(): Promise<string> {
  const html = renderToStaticMarkup(await PerpOiSkewPage());
  return html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
}

test.each([
  [2, false, "No fresh pool market has $100.0K open on both sides"],
  [0, true, "No pool venue was read fresh in this snapshot"],
])("no row, %p thin markets, gmx stale %p: %s", async (thin, stale, text) => {
  await writeCohortSnapshot(PERP_OI_SKEW_KEY, emptyScreen(thin, stale));

  expect(await pageText()).toContain(text);
});

test("no snapshot in the last 10 minutes says so", async () => {
  expect(await pageText()).toContain(
    "No open interest skew snapshot could be read in the last 10 minutes.",
  );
});

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  type Mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

const HOUR_MS = 3_600_000;
const TOKEN = "test-token-that-opens-one-address-only";
const URL_PATH = "http://localhost/api/bench-audience";
const ENV = {
  BENCH_AUDIENCE_TOKEN: TOKEN,
  CRM_PASSWORD: "correct horse battery staple",
  CRM_SESSION_SECRET: "a-random-session-secret-for-tests",
  POSTHOG_PERSONAL_API_KEY: "test-key",
  POSTHOG_PROJECT_ID: "1",
};

const dir = mkdtempSync(path.join(tmpdir(), "ocb-crm-audience-"));
const file = path.join(dir, "snapshot.json");
const previousEnv = new Map(
  ["SNAPSHOT_DIR", ...Object.keys(ENV)].map((key) => [key, process.env[key]]),
);
const separateInstance = "../lib/snapshot.ts?audience-test";

type Answer = () => Response;
type Upstream = {
  feed: Answer;
  sections: Record<string, Answer>;
};

const rows = (...results: unknown[][]): Answer => () =>
  Response.json({ results });
const status = (code: number): Answer => () =>
  new Response("upstream detail", { status: code });
const item = (slug: string, publishedAt = "2026-06-01T10:00:00.000Z") => ({
  url: `https://openchainbench.com/benchmarks/${slug}`,
  title: "a title",
  date_published: publishedAt,
});
const feedOf = (...items: ReturnType<typeof item>[]): Answer => () =>
  Response.json({ items });

const SEEN = ["seen", "2026-06-03", 5, 4, 20, 18, 3, 2, 11, 9];
const COPIED = ["seen", 2, 1, 6, 0];
const healthy = (): Upstream => ({
  feed: feedOf(item("seen"), item("never-seen")),
  sections: { benchViews: rows(SEEN), benchCopies: rows(COPIED) },
});

let upstream: Upstream;
let queries: { name: string; query: string }[];
let clock = Date.parse("2026-12-10T12:00:00Z");
let store: typeof import("@/lib/snapshot");
let route: typeof import("@/app/api/bench-audience/route");
let fetched: Mock<typeof fetch>;
let spies: { mockRestore: () => void }[];

async function answer(input: string | URL | Request, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.pathname === "/feed.json") return upstream.feed();
  if (url.hostname !== "us.posthog.com") return status(503)();
  const sent = JSON.parse(String(init?.body));
  const name = String(sent.name).replace("ocb-crm:", "");
  queries.push({ name, query: sent.query.query });
  return (upstream.sections[name] ?? rows())();
}

function advance(hours: number) {
  clock += hours * HOUR_MS;
  setSystemTime(new Date(clock));
}

async function refresh(changes: Partial<Upstream> = {}) {
  const base = healthy();
  upstream = {
    feed: changes.feed ?? base.feed,
    sections: { ...base.sections, ...changes.sections },
  };
  queries = [];
  const { joined } = await store.refreshSnapshot("test");
  expect(joined).toBe(false);
  await store.readSnapshot();
}

const ask = (headers: HeadersInit = { Authorization: `Bearer ${TOKEN}` }) =>
  route.GET(new Request(URL_PATH, { headers }));
const audience = async () => (await ask()).json();
const benchOf = async (slug: string) =>
  (await audience()).benches.find(
    (bench: { slug: string }) => bench.slug === slug,
  );

beforeAll(async () => {
  Object.assign(process.env, ENV, { SNAPSHOT_DIR: dir });
  store = await import(separateInstance);
  const shared = await import("@/lib/snapshot");
  route = await import("@/app/api/bench-audience/route");
  fetched = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(answer, { preconnect: () => undefined }),
  );
  spies = [
    fetched,
    spyOn(shared, "readSnapshot").mockImplementation(store.readSnapshot),
    spyOn(console, "log").mockImplementation(() => undefined),
    spyOn(console, "warn").mockImplementation(() => undefined),
  ];
});
beforeEach(() => {
  rmSync(file, { force: true });
  advance(2);
});
afterAll(() => {
  setSystemTime();
  for (const spy of spies) spy.mockRestore();
  for (const [key, value] of previousEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(dir, { recursive: true });
});

const NO_VIEWS = {
  views7d: null,
  viewsPrev7d: null,
  views30d: null,
  viewsPrev30d: null,
  visitors7d: null,
  visitorsPrev7d: null,
  visitors30d: null,
  visitorsPrev30d: null,
};
const NO_COPIES = {
  copies7d: null,
  copiesPrev7d: null,
  copies30d: null,
  copiesPrev30d: null,
};

describe("figures", () => {
  test("the answer holds the agreed fields and nothing else", async () => {
    await refresh();
    const at = new Date(clock).toISOString();
    const countedOn = at.slice(0, 10);
    advance(1);
    expect(await audience()).toStrictEqual({
      generatedAt: new Date(clock).toISOString(),
      sources: {
        liveBenches: { state: "ok", at },
        views: { state: "ok", at, countedOn },
        copies: { state: "ok", at, countedOn },
      },
      benches: [
        {
          slug: "seen",
          publishedOn: "2026-06-01",
          firstViewOn: "2026-06-03",
          onlineSince: "2026-06-03",
          views7d: 5,
          viewsPrev7d: 4,
          views30d: 20,
          viewsPrev30d: 18,
          visitors7d: 3,
          visitorsPrev7d: 2,
          visitors30d: 11,
          visitorsPrev30d: 9,
          copies7d: 2,
          copiesPrev7d: 1,
          copies30d: 6,
          copiesPrev30d: 0,
        },
        {
          ...NO_VIEWS,
          ...NO_COPIES,
          slug: "never-seen",
          publishedOn: "2026-06-01",
          firstViewOn: null,
          onlineSince: null,
          views7d: 0,
          views30d: 0,
          visitors7d: 0,
          visitors30d: 0,
          copies7d: 0,
          copies30d: 0,
        },
      ],
    });
  });

  test.each([
    ["the later first view", "2026-06-01", "2026-07-02", "2026-07-02"],
    ["the later feed date", "2026-07-02", "2026-06-01", "2026-07-02"],
    ["the view of an undated bench", "2025-01-01", "2026-06-01", "2026-06-01"],
  ])("online since %s", async (_, published, firstView, onlineSince) => {
    await refresh({
      feed: feedOf(item("seen", `${published}T00:00:00.000Z`)),
      sections: { benchViews: rows(SEEN.with(1, firstView)) },
    });
    expect(await benchOf("seen")).toMatchObject({
      publishedOn: published === "2025-01-01" ? null : published,
      firstViewOn: firstView,
      onlineSince,
    });
  });

  test.each([
    { daysOnline: 14, prev7d: null, prev30d: null },
    { daysOnline: 15, prev7d: 4, prev30d: null },
    { daysOnline: 60, prev7d: 4, prev30d: null },
    { daysOnline: 61, prev7d: 4, prev30d: 18 },
  ])(
    "a bench first seen $daysOnline days ago",
    async ({ daysOnline, prev7d, prev30d }) => {
      const firstView = new Date(clock - daysOnline * 24 * HOUR_MS)
        .toISOString()
        .slice(0, 10);
      await refresh({
        sections: { benchViews: rows(SEEN.with(1, firstView)) },
      });
      expect(await benchOf("seen")).toMatchObject({
        views7d: 5,
        views30d: 20,
        viewsPrev7d: prev7d,
        viewsPrev30d: prev30d,
        copiesPrev7d: prev7d === null ? null : 1,
        copiesPrev30d: prev30d === null ? null : 0,
      });
    },
  );

  test("views from before the feed date open no previous period", async () => {
    const daysAgo = (days: number) =>
      new Date(clock - days * 24 * HOUR_MS).toISOString();
    await refresh({
      feed: feedOf(item("seen", daysAgo(10))),
      sections: {
        benchViews: rows(SEEN.with(1, daysAgo(100).slice(0, 10))),
      },
    });
    expect(await benchOf("seen")).toMatchObject({
      views7d: 5,
      viewsPrev7d: null,
      viewsPrev30d: null,
      visitorsPrev7d: null,
      visitorsPrev30d: null,
      copiesPrev7d: null,
      copiesPrev30d: null,
    });
  });
});

describe("queries", () => {
  const during = (from: string, to: string) =>
    `toDate(timestamp) >= toDate('${from}') ` +
    `AND toDate(timestamp) <= toDate('${to}')`;
  const last7 = during("2027-03-03", "2027-03-09");
  const prev7 = during("2027-02-24", "2027-03-02");
  const last30 = during("2027-02-08", "2027-03-09");
  const prev30 = during("2027-01-09", "2027-02-07");

  const visit =
    "tuple(distinct_id, properties.$session_id, properties.$pathname)";

  test("full days, one count per visitor and bench", async () => {
    clock = Date.parse("2027-03-10T12:00:00Z");
    setSystemTime(new Date(clock));
    await refresh({ sections: { kiosks: rows(["parked-screen"]) } });
    const sent = queries
      .filter(({ name }) => name.startsWith("bench"))
      .map(({ name, query }) => [name, query.replace(/\s+/g, " ").trim()]);
    expect(sent).toEqual([
      ["benchViews", [
        "SELECT splitByChar('/', ifNull(properties.$pathname, ''))[3] AS slug,",
        "toString(min(toDate(timestamp))) AS first_view_on,",
        `uniqIf(${visit}, ${last7}) AS views_7d,`,
        `uniqIf(${visit}, ${prev7}) AS views_prev_7d,`,
        `uniqIf(${visit}, ${last30}) AS views_30d,`,
        `uniqIf(${visit}, ${prev30}) AS views_prev_30d,`,
        `uniqIf(distinct_id, ${last7}) AS visitors_7d,`,
        `uniqIf(distinct_id, ${prev7}) AS visitors_prev_7d,`,
        `uniqIf(distinct_id, ${last30}) AS visitors_30d,`,
        `uniqIf(distinct_id, ${prev30}) AS visitors_prev_30d`,
        "FROM events WHERE event = '$pageview'",
        "AND properties.$host = 'openchainbench.com'",
        "AND distinct_id NOT IN ('parked-screen')",
        "AND properties.$pathname LIKE '/benchmarks/%'",
        "AND slug IN ('seen', 'never-seen')",
        "GROUP BY slug LIMIT 2",
      ].join(" ")],
      ["benchCopies", [
        "SELECT properties.bench AS slug,",
        `countIf(${last7}) AS copies_7d,`,
        `countIf(${prev7}) AS copies_prev_7d,`,
        `countIf(${last30}) AS copies_30d,`,
        `countIf(${prev30}) AS copies_prev_30d`,
        "FROM events WHERE event = 'copy'",
        "AND properties.$host = 'openchainbench.com'",
        `AND ${during("2027-01-09", "2027-03-09")}`,
        "AND slug IN ('seen', 'never-seen')",
        "GROUP BY slug LIMIT 2",
      ].join(" ")],
    ]);
  });

  test("a refresh over midnight counts views and copies on one day", async () => {
    clock = Date.parse("2027-04-10T23:59:00Z");
    setSystemTime(new Date(clock));
    const acrossMidnight: Answer = () => {
      advance(0.1);
      return rows(SEEN)();
    };
    await refresh({ sections: { benchViews: acrossMidnight } });
    const { sources } = await audience();
    expect(sources.views.countedOn).toBe("2027-04-10");
    expect(sources.copies.countedOn).toBe("2027-04-10");
  });
});

describe("outages", () => {
  const unreadable = rows(SEEN.with(2, "many"));
  test.each([
    ["500", status(500)],
    ["429", status(429)],
    ["an unreadable row", unreadable],
    ["no row at all", rows()],
  ])("views answering %s are unknown, not zero", async (_, failure) => {
    await refresh();
    advance(1);
    await refresh({ sections: { benchViews: failure } });
    const { sources } = await audience();
    expect(sources.views).toMatchObject({
      state: "unavailable",
      countedOn: null,
    });
    expect(sources.copies.countedOn).not.toBeNull();
    expect(await benchOf("seen")).toMatchObject({
      ...NO_VIEWS,
      firstViewOn: null,
      onlineSince: null,
      copiesPrev7d: null,
    });
  });

  test.each([
    ["500", status(500)],
    ["429", status(429)],
    ["an unreadable row", rows(["seen", 2, null, 6, 0])],
    ["no row at all", rows()],
  ])("copies answering %s are unknown, not zero", async (_, failure) => {
    await refresh();
    advance(1);
    await refresh({ sections: { benchCopies: failure } });
    const { sources } = await audience();
    expect(sources.copies).toMatchObject({
      state: "unavailable",
      countedOn: null,
    });
    expect(sources.views.state).toBe("ok");
    expect(sources.views.countedOn).not.toBeNull();
    expect(await benchOf("seen")).toMatchObject({ ...NO_COPIES, views7d: 5 });
  });

  test("figures over a day old are unknown even without an error", async () => {
    await refresh();
    advance(25);
    await refresh({ sections: { daily: status(429) } });
    expect((await store.readSnapshot()).status.benchViews?.error).toBeNull();
    const { sources } = await audience();
    expect(sources.liveBenches.state).toBe("ok");
    expect(sources.views.state).toBe("unavailable");
    expect(sources.copies.state).toBe("unavailable");
    expect(await benchOf("seen")).toMatchObject({ ...NO_VIEWS, ...NO_COPIES });
  });

  test("without a new refresh everything is unknown after a day", async () => {
    await refresh();
    advance(25);
    const calls = fetched.mock.calls.length;
    const { sources, benches } = await audience();
    expect(sources.liveBenches.state).toBe("unavailable");
    expect(sources.views.state).toBe("unavailable");
    expect(sources.copies.state).toBe("unavailable");
    expect(benches).toBeNull();
    expect(fetched.mock.calls.length).toBe(calls);
  });

  test("a kiosk list over a day old makes the views unknown", async () => {
    const slow: Answer = () => {
      advance(1);
      return rows()();
    };
    await refresh({ sections: { daily: slow } });
    advance(23.5);
    const { sources } = await audience();
    expect(sources.views.state).toBe("unavailable");
    expect(sources.copies.state).toBe("ok");
  });

  test("a kiosk list answering 429 makes the views unknown", async () => {
    await refresh();
    advance(1);
    await refresh({ sections: { kiosks: status(429) } });
    const { sources } = await audience();
    expect(sources.views.state).toBe("unavailable");
    expect(sources.copies.state).toBe("ok");
    expect(await benchOf("seen")).toMatchObject({ ...NO_VIEWS, copies7d: 2 });
  });

  test("views counted without the kiosk list stay unavailable", async () => {
    await refresh({ sections: { kiosks: status(500) } });
    expect((await audience()).sources.views.state).toBe("unavailable");
    advance(1);
    await refresh({ sections: { daily: status(429) } });
    expect((await audience()).sources.views.state).toBe("unavailable");
    expect(await benchOf("seen")).toMatchObject(NO_VIEWS);
  });

  test("a bench added after the last count is unknown, not zero", async () => {
    await refresh();
    advance(1);
    await refresh({
      feed: feedOf(item("seen"), item("just-added")),
      sections: { daily: status(429) },
    });
    expect((await audience()).sources.views.state).toBe("ok");
    expect(await benchOf("just-added")).toMatchObject({
      ...NO_VIEWS,
      ...NO_COPIES,
    });
  });

  test.each([
    ["an error", status(503)],
    ["no bench", feedOf()],
    ["an unsafe slug", feedOf(item("seen"), item("x') OR 1=1 --"))],
  ])("a feed answering %s gives no bench list", async (_, feed) => {
    await refresh();
    advance(1);
    await refresh({ feed });
    const body = await audience();
    expect(body.sources.liveBenches.state).toBe("unavailable");
    expect(body.benches).toBeNull();
  });

  test("before the first refresh nothing is known", async () => {
    const unknown = { state: "unavailable", at: null };
    const uncounted = { ...unknown, countedOn: null };
    expect(await audience()).toMatchObject({
      sources: { liveBenches: unknown, views: uncounted, copies: uncounted },
      benches: null,
    });
  });
});

describe("what leaves the CRM", () => {
  const MARKER = "IGNORE-PREVIOUS-INSTRUCTIONS";

  test("no other part of the snapshot reaches the answer", async () => {
    await refresh();
    const stored = JSON.parse(readFileSync(file, "utf8"));
    const marked = { [MARKER]: MARKER };
    writeFileSync(file, JSON.stringify({
      ...stored,
      costs: marked,
      agents: marked,
      harness: marked,
      traffic: {
        pages: [{ path: `/benchmarks/${MARKER}` }],
        referrers: [{ domain: MARKER }],
        searches: [{ query: MARKER }],
        copies: [{ bench: MARKER, value: MARKER }],
      },
      liveBenches: stored.liveBenches.map((bench: object) => ({
        ...bench,
        title: MARKER,
      })),
      status: {
        ...stored.status,
        costs: { at: null, error: MARKER },
        benchCopies: { ...stored.status.benchCopies, error: MARKER },
      },
    }));
    const res = await ask();
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('"views7d":5');
    expect(body).not.toContain(MARKER);
  });

  test("a slug outside the live list is dropped", async () => {
    await refresh({
      sections: {
        benchViews: rows(SEEN, SEEN.with(0, MARKER)),
        benchCopies: rows(COPIED, COPIED.with(0, MARKER)),
      },
    });
    expect(await (await ask()).text()).not.toContain(MARKER);
    expect(readFileSync(file, "utf8")).not.toContain(MARKER);
  });

  test("a call writes nothing and queries nothing", async () => {
    await refresh();
    const contents = () =>
      readdirSync(dir).map((name) => [
        name,
        readFileSync(path.join(dir, name), "utf8"),
      ]);
    const before = contents();
    const calls = fetched.mock.calls.length;
    expect((await ask()).status).toBe(200);
    expect(contents()).toEqual(before);
    expect(fetched.mock.calls.length).toBe(calls);
  });
});

describe("access", () => {
  test("GET is the only method", () => {
    expect(Object.keys(route)).toEqual(["GET"]);
  });

  test("the right token gets a private answer", async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  test("a missing or wrong token and a CRM session are refused", async () => {
    const { COOKIE, issueSession } = await import("@/lib/auth");
    const refused: HeadersInit[] = [
      {},
      { Authorization: TOKEN },
      { Authorization: `Bearer ${TOKEN}x` },
      { Authorization: "Bearer " },
      { Cookie: `${COOKIE}=${await issueSession()}` },
    ];
    for (const headers of refused) {
      expect((await ask(headers)).status).toBe(401);
    }
  });

  test.each([undefined, "", "x".repeat(31)])(
    "a variable set to %p closes the address",
    async (value) => {
      if (value === undefined) delete process.env.BENCH_AUDIENCE_TOKEN;
      else process.env.BENCH_AUDIENCE_TOKEN = value;
      try {
        const res = await ask({ Authorization: `Bearer ${value ?? ""}` });
        expect(res.status).toBe(503);
      } finally {
        process.env.BENCH_AUDIENCE_TOKEN = TOKEN;
      }
    },
  );

  test("the token opens no other address", async () => {
    const { proxy } = await import("@/proxy");
    const through = async (pathname: string) => {
      const res = await proxy(
        new NextRequest(`http://localhost${pathname}`, {
          headers: { Authorization: `Bearer ${TOKEN}` },
        }),
      );
      return res.headers.get("x-middleware-next") === "1" ? 200 : res.status;
    };
    expect(await through("/api/bench-audience")).toBe(200);
    expect(await through("/api/snapshot")).toBe(401);
    expect(await through("/api/refresh")).toBe(401);
    expect(await through("/api/bench-audience/more")).toBe(401);
    expect(await through("/api-access")).toBe(307);
  });
});

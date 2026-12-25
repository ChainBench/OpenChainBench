import {
  afterAll,
  beforeAll,
  describe,
  expect,
  type Mock,
  spyOn,
  test,
} from "bun:test";
import {
  type PullRequest,
  contributions,
  loadPullRequests,
} from "@/lib/github";

const REPOSITORY = "ChainBench/OpenChainBench";

type SearchItem = {
  repository: string;
  state: "open" | "closed";
  created_at: string;
  pull_request?: { merged_at: string | null };
  user: { login: string; type: string } | null;
};

function item(
  login: string,
  day: string,
  outcome: "merged" | "open" | "closed" = "merged",
): SearchItem {
  const at = `${day}T12:00:00Z`;
  return {
    repository: REPOSITORY,
    state: outcome === "open" ? "open" : "closed",
    created_at: at,
    pull_request: { merged_at: outcome === "merged" ? at : null },
    user: { login, type: "User" },
  };
}

function matches(found: SearchItem, term: string): boolean {
  const [qualifier, value] = term.split(":");
  switch (qualifier) {
    case "repo":
      return found.repository === value;
    case "is":
      return value === "pr" && found.pull_request !== undefined;
    case "-author":
      return found.user?.login !== value;
    default:
      throw new Error(`unexpected search term ${term}`);
  }
}

function searchAnswer(url: URL, all: SearchItem[]): Response {
  const terms = (url.searchParams.get("q") ?? "").split(" ");
  const items = all.filter((found) =>
    terms.every((term) => matches(found, term)));
  const size = Number(url.searchParams.get("per_page"));
  const start = (Number(url.searchParams.get("page")) - 1) * size;
  return Response.json({
    total_count: items.length,
    incomplete_results: false,
    items: items.slice(start, start + size),
  });
}

const NOW = Date.parse("2026-12-25T15:00:00Z");
const pull = (
  login: string,
  openedAt: string,
  state: PullRequest["state"] = "merged",
): PullRequest => ({ login, openedAt, state });

describe("contributions", () => {
  test("each account has its counts, first PR and last PR", () => {
    const { opened, merged, open, closed, contributors } = contributions([
      pull("ana", "2026-11-02T08:00:00Z", "closed"),
      pull("ana", "2026-10-01T08:00:00Z"),
      pull("ana", "2026-12-20T08:00:00Z", "open"),
    ], { days: null, now: NOW });
    expect({ opened, merged, open, closed })
      .toEqual({ opened: 3, merged: 1, open: 1, closed: 1 });
    expect(contributors).toEqual([{
      login: "ana",
      opened: 3,
      merged: 1,
      open: 1,
      closed: 1,
      firstAt: "2026-10-01T08:00:00Z",
      lastAt: "2026-12-20T08:00:00Z",
    }]);
  });

  test("sorted by merged, then PRs, then most recent PR", () => {
    const { contributors } = contributions([
      pull("older", "2026-10-01T08:00:00Z"),
      pull("recent", "2026-11-01T08:00:00Z"),
      pull("busier", "2026-09-20T08:00:00Z"),
      pull("busier", "2026-09-21T08:00:00Z", "closed"),
      pull("top", "2026-09-10T08:00:00Z"),
      pull("top", "2026-09-11T08:00:00Z"),
      pull("unmerged", "2026-12-24T08:00:00Z", "open"),
    ], { days: null, now: NOW });
    expect(contributors.map((c) => c.login))
      .toEqual(["top", "busier", "recent", "older", "unmerged"]);
  });

  const mixed = [
    pull("returning", "2026-10-01T08:00:00Z"),
    pull("returning", "2026-12-24T08:00:00Z", "open"),
    pull("newcomer", "2026-12-18T15:00:00Z"),
    pull("november", "2026-11-26T08:00:00Z"),
    pull("gone", "2026-11-25T14:59:59Z"),
  ];

  test("7 days count only their PRs; who comes back is not new", () => {
    const week = contributions(mixed, { days: 7, now: NOW });
    expect(week.opened).toBe(2);
    expect(week.newcomers).toBe(1);
    expect(week.contributors).toMatchObject([
      { login: "newcomer", opened: 1 },
      {
        login: "returning",
        opened: 1,
        merged: 0,
        firstAt: "2026-10-01T08:00:00Z",
      },
    ]);
  });

  test("all time counts as new the first PRs of the last 30 days", () => {
    const all = contributions(mixed, { days: null, now: NOW });
    expect(all.contributors).toHaveLength(4);
    expect(all.newcomers).toBe(2);
  });
});

describe("loadPullRequests", () => {
  let fetched: Mock<typeof fetch>;
  beforeAll(() => {
    fetched = spyOn(globalThis, "fetch");
  });
  afterAll(() => fetched.mockRestore());

  const answer = (respond: (url: URL) => Response) =>
    fetched.mockImplementation(Object.assign(
      async (input: string | URL | Request) =>
        respond(new URL(input instanceof Request ? input.url : input)),
      { preconnect: () => undefined },
    ));

  test("more than 100 PRs are read page after page", async () => {
    const items = Array.from({ length: 205 }, (_, i) =>
      item(`user-${i}`, "2026-11-01"));
    answer((url) => searchAnswer(url, items));
    const pulls = await loadPullRequests();
    expect(new Set(pulls.map((p) => p.login)).size).toBe(205);
  });

  test("only outside pull requests of the repository are read", async () => {
    const team = [
      "Flotapponnier",
      "florent-sys",
      "ether-eye",
      "Marco75116",
      "NBMSacha",
      "tomad9",
      "ChristianOGB",
      "ChainBench",
    ].map((login) => item(login, "2026-11-01"));
    const issue = {
      ...item("reporter", "2026-11-01"),
      pull_request: undefined,
    };
    const elsewhere = {
      ...item("neighbour", "2026-11-01"),
      repository: "ChainBench/another",
    };
    const outside = item("ana", "2026-11-03");
    answer((url) =>
      searchAnswer(url, [...team, issue, elsewhere, outside]));
    expect((await loadPullRequests()).map((found) => found.login))
      .toEqual(["ana"]);
  });

  test("bots are left out and a deleted account is ghost", async () => {
    const bot = {
      ...item("renovate[bot]", "2026-11-01"),
      user: { login: "renovate[bot]", type: "Bot" },
    };
    const deleted = { ...item("", "2026-11-02", "closed"), user: null };
    answer((url) =>
      searchAnswer(url, [bot, deleted, item("ana", "2026-11-03", "open")]));
    expect(await loadPullRequests()).toEqual([
      pull("ghost", "2026-11-02T12:00:00Z", "closed"),
      pull("ana", "2026-11-03T12:00:00Z", "open"),
    ]);
  });

  const page = { total_count: 1, incomplete_results: false, items: [] };
  test.each([
    ["a refused search", () => new Response("", { status: 403 }), "403"],
    [
      "partial results",
      () => Response.json({ ...page, incomplete_results: true }),
      "incomplete",
    ],
    [
      "more PRs than the search can return",
      () => Response.json({ ...page, total_count: 1001 }),
      "1000 at most",
    ],
    ["a page that comes back empty", () => Response.json(page), "0 of 1"],
  ])("%s fails", async (_, respond, message) => {
    answer(respond);
    await expect(loadPullRequests()).rejects.toThrow(message);
  });
});

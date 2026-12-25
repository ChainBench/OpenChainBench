import {
  afterAll,
  beforeAll,
  describe,
  expect,
  type Mock,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import ContributorsPage from "@/app/contributors/page";
import type { PullRequest } from "@/lib/github";
import * as store from "@/lib/snapshot";

const NOW = "2026-12-25T15:00:00Z";
const loaded: store.SectionStatus = { at: NOW, error: null };
let stored: store.Snapshot;
let read: Mock<typeof store.readSnapshot>;
beforeAll(async () => {
  setSystemTime(new Date(NOW));
  stored = await store.readSnapshot();
  read = spyOn(store, "readSnapshot");
});
afterAll(() => {
  setSystemTime();
  read.mockRestore();
});

async function render(
  pullRequests: PullRequest[] | null,
  { d, github = loaded }: {
    d?: string | string[];
    github?: store.SectionStatus;
  } = {},
) {
  read.mockResolvedValue({ ...stored, pullRequests, status: { github } });
  return renderToStaticMarkup(
    await ContributorsPage({ searchParams: Promise.resolve({ d }) }),
  );
}

const textsOf = (html: string, tag: string) =>
  [...html.matchAll(new RegExp(`<${tag}[ >].*?</${tag}>`, "g"))]
    .map(([element]) => element.replace(/<[^>]+>/g, ""));
const rowsOf = (html: string) =>
  html.split("<tr>").slice(1).map((row) => [
    ...textsOf(row, "th"),
    ...textsOf(row, "td"),
  ]);
const accounts = (html: string) =>
  rowsOf(html).slice(1).map(([login]) => login);
const cardsOf = (html: string) =>
  html.split('<div class="panel').slice(1).map((card) =>
    textsOf(card, "p").slice(0, 3));
const switchOf = (html: string) =>
  html.split('aria-label="Reporting window">')[1]?.split("</nav>")[0] ?? "";
const currentPeriod = (html: string) =>
  html.match(/aria-current="true"[^>]*>([^<]+)</)?.[1];

const pull = (
  login: string,
  day: string,
  state: PullRequest["state"],
): PullRequest => ({ login, openedAt: `${day}T12:00:00Z`, state });
const pulls = [
  ...Array.from({ length: 6 }, () => pull("ana", "2026-10-01", "merged")),
  pull("ana", "2026-10-02", "closed"),
  pull("ana", "2026-10-03", "open"),
  pull("ana", "2026-10-04", "open"),
  pull("bo", "2026-12-10", "merged"),
  pull("bo", "2026-12-11", "open"),
  pull("cy", "2026-12-22", "open"),
  pull("di", "2026-12-24", "open"),
];

describe("the contributors page", () => {
  test("all time shows each figure in its card and column", async () => {
    const html = await render(pulls);
    expect(html).toContain("outside the team, since 1 Oct 2026<");
    expect(cardsOf(html)).toEqual([
      ["Contributors", "4", "2 with a merged PR"],
      ["New, last 30 days", "3", "first PR opened in the last 30 days"],
      ["PRs opened", "13", "1 closed without merge"],
      ["PRs merged", "7", "5 open"],
    ]);
    expect(rowsOf(html).slice(0, 2)).toEqual([
      ["GitHub account", "PRs", "Merged", "Open", "Closed", "First PR",
        "Last PR"],
      ["ana", "9", "6", "2", "1", "1 Oct 2026", "4 Oct 2026"],
    ]);
    expect(accounts(html)).toEqual(["ana", "bo", "di", "cy"]);
    expect(html).toContain('href="https://github.com/ChainBench/' +
      'OpenChainBench/pulls?q=is%3Apr+author%3Aana"');
  });

  test("the switch links to each period and marks the chosen one", async () => {
    const html = await render(pulls, { d: "7" });
    const links = switchOf(html).matchAll(/href="([^"]+)"[^>]*>([^<]+)</g);
    expect([...links].map(([, href, label]) => [label, href])).toEqual([
      ["7 d", "/contributors?d=7"],
      ["30 d", "/contributors?d=30"],
      ["All", "/contributors"],
    ]);
    expect(currentPeriod(html)).toBe("7 d");
    expect(html).toContain("opened in the last 7 days<");
    expect(cardsOf(html)[1]).toEqual(
      ["New, last 7 days", "2", "first PR opened in the last 7 days"],
    );
    expect(accounts(html)).toEqual(["di", "cy"]);
  });

  test.each([["90"], [["7", "30"]]])("d=%p shows all time", async (d) => {
    expect(currentPeriod(await render(pulls, { d }))).toBe("All");
  });

  const outage = { at: "2026-12-17T15:00:00Z", error: "403" };
  test("in an outage the period ends at the last loaded data", async () => {
    const known = pulls.slice(0, 11);
    const html = await render(known, { d: "7", github: outage });
    expect(accounts(html)).toEqual(["bo"]);
    expect(html).toContain("opened in the last 7 days, as of 17 Dec 2026<");
  });

  test.each([
    ["never loaded", null, loaded, "arrive with the next refresh"],
    [
      "never loaded and refused",
      null,
      { at: null, error: "403" },
      "GitHub did not answer. The next refresh tries again.",
    ],
    ["no PR at all", [], loaded, "No pull request from outside the team yet"],
    [
      "an empty period",
      pulls.slice(0, 9),
      loaded,
      "No pull request opened in the last 7 days",
    ],
  ])("%s has its own text", async (_, pullRequests, github, text) => {
    expect(await render(pullRequests, { d: "7", github })).toContain(text);
  });
});

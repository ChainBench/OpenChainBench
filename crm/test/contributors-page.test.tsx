import {
  afterAll,
  beforeAll,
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

let stored: store.Snapshot;
let read: Mock<typeof store.readSnapshot>;
beforeAll(async () => {
  setSystemTime(new Date("2026-12-25T15:00:00Z"));
  stored = await store.readSnapshot();
  read = spyOn(store, "readSnapshot");
});
afterAll(() => {
  setSystemTime();
  read.mockRestore();
});

async function render(
  pullRequests: PullRequest[] | null,
  d?: string | string[],
) {
  read.mockResolvedValue({ ...stored, pullRequests });
  return renderToStaticMarkup(
    await ContributorsPage({ searchParams: Promise.resolve({ d }) }),
  );
}
const accounts = (html: string) =>
  [...html.matchAll(/author%3A([\w-]+)"/g)].map(([, login]) => login);
const currentPeriod = (html: string) =>
  html.match(/aria-current="true"[^>]*>([^<]+)</)?.[1];

const pulls: PullRequest[] = [
  { login: "ana", openedAt: "2026-10-01T12:00:00Z", state: "merged" },
  { login: "ana", openedAt: "2026-10-02T12:00:00Z", state: "merged" },
  { login: "bo", openedAt: "2026-12-24T12:00:00Z", state: "open" },
];

test("all time is the default and lists every account", async () => {
  const html = await render(pulls);
  expect(html).toContain("outside the team, since 1 Oct 2026");
  expect(html).toContain("1 with a merged PR");
  expect(accounts(html)).toEqual(["ana", "bo"]);
  expect(currentPeriod(html)).toBe("All");
});

test("the chosen period filters the rows and stays marked", async () => {
  const html = await render(pulls, "7");
  expect(html).toContain("opened in the last 7 days");
  expect(html).toContain("New, last 7 days");
  expect(accounts(html)).toEqual(["bo"]);
  expect(currentPeriod(html)).toBe("7 d");
});

test.each([["90"], [["7", "30"]]])("d=%p shows all time", async (d) => {
  expect(currentPeriod(await render(pulls, d))).toBe("All");
});

test.each([
  ["never loaded", null, "arrive with the next refresh"],
  ["no PR at all", [], "No pull request from outside the team yet"],
  ["an empty period", pulls.slice(0, 2), "No pull request opened in the last"],
])("%s has its own text", async (_, pullRequests, text) => {
  expect(await render(pullRequests, "7")).toContain(text);
});

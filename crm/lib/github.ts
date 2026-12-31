import { z } from "zod";
import { DAY_MS } from "@/lib/days";

const REPOSITORY = "ChainBench/OpenChainBench";
const TEAM = [
  "Flotapponnier",
  "florent-sys",
  "ether-eye",
  "Marco75116",
  "NBMSacha",
  "tomad9",
  "ChristianOGB",
  "ChainBench",
] as const;
const PAGE_SIZE = 100;
const SEARCH_LIMIT = 1000;
const DELETED_ACCOUNT = "ghost";
export const NEWCOMER_DAYS = 30;

const searchSchema = z.object({
  total_count: z.number(),
  incomplete_results: z.boolean(),
  items: z.array(z.object({
    state: z.enum(["open", "closed"]),
    created_at: z.iso.datetime(),
    pull_request: z.object({ merged_at: z.string().nullable() }),
    user: z.object({ login: z.string(), type: z.string() }).nullable(),
  })),
});
type SearchPage = z.infer<typeof searchSchema>;
type SearchItem = SearchPage["items"][number];

export type PullRequest = {
  login: string;
  openedAt: string;
  state: "merged" | "open" | "closed";
};

type Counts = {
  opened: number;
  merged: number;
  open: number;
  closed: number;
};

export type Contributor = Counts & {
  login: string;
  firstAt: string;
  lastAt: string;
};

export type Contributions = Counts & {
  newcomers: number;
  contributors: Contributor[];
};

async function searchPage(page: number): Promise<SearchPage> {
  const query = new URLSearchParams({
    q: [
      `repo:${REPOSITORY}`,
      "is:pr",
      ...TEAM.map((login) => `-author:${login}`),
    ].join(" "),
    sort: "created",
    order: "asc",
    per_page: String(PAGE_SIZE),
    page: String(page),
  });
  const res = await fetch(`https://api.github.com/search/issues?${query}`, {
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub search answered ${res.status}`);
  const found = searchSchema.parse(await res.json());
  if (found.incomplete_results) {
    throw new Error("GitHub search returned incomplete results");
  }
  if (found.total_count > SEARCH_LIMIT) {
    throw new Error(
      `GitHub search found ${found.total_count} pull requests and ` +
        `returns ${SEARCH_LIMIT} at most`,
    );
  }
  return found;
}

const toPullRequest = (found: SearchItem): PullRequest => ({
  login: found.user?.login ?? DELETED_ACCOUNT,
  openedAt: found.created_at,
  state: found.pull_request.merged_at === null ? found.state : "merged",
});

export async function loadPullRequests(): Promise<PullRequest[]> {
  const items: SearchItem[] = [];
  let total = 0;
  for (let page = 1; page === 1 || items.length < total; page += 1) {
    const found = await searchPage(page);
    total = found.total_count;
    items.push(...found.items);
    if (found.items.length === 0 && items.length < total) {
      throw new Error(
        `GitHub search returned ${items.length} of ${total} pull requests`,
      );
    }
  }
  return items
    .filter((found) => found.user?.type !== "Bot")
    .map(toPullRequest);
}

const byDate = (pulls: PullRequest[]) =>
  pulls.toSorted((a, b) => a.openedAt.localeCompare(b.openedAt));

export function firstOpenedAt(pulls: PullRequest[]): string | null {
  return byDate(pulls)[0]?.openedAt ?? null;
}

const countByState = (pulls: PullRequest[]): Counts => ({
  opened: pulls.length,
  merged: pulls.filter((pull) => pull.state === "merged").length,
  open: pulls.filter((pull) => pull.state === "open").length,
  closed: pulls.filter((pull) => pull.state === "closed").length,
});

export function contributions(
  pulls: PullRequest[],
  { days, now }: { days: number | null; now: number },
): Contributions {
  const openedWithin = (at: string, length: number) =>
    Date.parse(at) >= now - length * DAY_MS;
  const shown = byDate(pulls).filter((pull) =>
    days === null || openedWithin(pull.openedAt, days));
  const firstAt = new Map(
    byDate(pulls).toReversed().map((pull) => [pull.login, pull.openedAt]),
  );
  const contributors = [...Map.groupBy(shown, (pull) => pull.login)]
    .flatMap(([login, own]) => {
      const [oldest, latest] = [own[0], own.at(-1)];
      if (!oldest || !latest) return [];
      return [{
        login,
        ...countByState(own),
        firstAt: firstAt.get(login) ?? oldest.openedAt,
        lastAt: latest.openedAt,
      }];
    })
    .toSorted((a, b) =>
      b.merged - a.merged ||
      b.opened - a.opened ||
      b.lastAt.localeCompare(a.lastAt));
  return {
    ...countByState(shown),
    newcomers: contributors.filter((contributor) =>
      openedWithin(contributor.firstAt, days ?? NEWCOMER_DAYS)).length,
    contributors,
  };
}

export function pullRequestsUrl(login: string): string {
  const query = new URLSearchParams({ q: `is:pr author:${login}` });
  return `https://github.com/${REPOSITORY}/pulls?${query}`;
}

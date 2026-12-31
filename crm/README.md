# OCB CRM

Internal dashboard for OpenChainBench: traffic (PostHog), data health (the
worker's index blob), harness health (Prometheus targets), the Dune plan and
outside contributors (GitHub).
One shared password, per-login sessions, one Railway service, no database.

## What it shows

| Page | Source | Numbers |
|---|---|---|
| Overview | PostHog, blob, Prometheus | status line (harness, benches, bot data), six headline figures (7 d vs previous 7 d) including **AI-referred visitors** (ChatGPT, Perplexity, Claude, Gemini, Copilot, …); each switches the 28 d daily chart; top 8 sources (domains or channels), pages (or entry pages), outbound hosts, countries (or devices) |
| Pages | PostHog | biggest gains and losses, every page with a filter by path and section, sort by visitors, change or pageviews, 25 per page, entry pages |
| Audience | PostHog | week by week over 4, 8 or 12 weeks of 7 full days (visitors, pageviews, sessions, pages per visitor, bounce, new visitors, returning share, came back the next week, search, AI), new vs returning, bounce, Core Web Vitals p75 by device, time on page by section, countries, devices, UTM sources, referring domains with their channel |
| X | the account overview file from X Analytics, imported by hand | the 13 figures of the file and the engagement rate over 7 or 30 days, up to the last imported day; each switches the daily chart; compared with the period before once all its days are imported |
| Actions | PostHog custom events | outbound clicks by destination host (visitors sent to providers), copies (endpoint, API URL, MCP, embed) per bench, searches with no result (content gaps), search queries with the result picked |
| Contributors | GitHub search API | pull requests from outside the team, over 7 days, 30 days or all time: contributors, new ones, PRs opened and merged; per account, PRs by state today, first and last PR |
| Data health | index blob, Prometheus, Dune | live / stale (> 24 h) / expired (> 7 d) benches per category, benches needing attention, scrape targets down, Dune credits and period end, the daily history kept on the volume |

The site captures `$pageview`, `$pageleave` and three custom events
(`outbound_click`, `copy`, `search`, see `src/lib/analytics.ts`; autocapture
off, nobody identified). Traffic pages read `$pageview`, the Actions page the
custom events; a visitor is a device cookie. Events from staging and
localhost are excluded (`properties.$host`).

Bench health reads `aggregate/index.json` (every bench with its status and
last run), not the sitemap blob: the worker drops expired chain RPC benches
from the sitemap before publishing, which is exactly what this page must show.

Contributors come from GitHub's public search API, without a token (10
searches a minute; a refresh uses one per 100 pull requests). The team's
logins, left out of the figures, are the `TEAM` list in `lib/github.ts`; add
new members there, and update the login of a renamed account: GitHub ignores
an unknown login without an error. Beyond 1000 pull requests the search cannot return them all
and the section fails instead of showing a partial count.

## How it stays under the PostHog rate limit

PostHog allows **2400 query requests per hour per organisation**, shared by
every key and every team member. This app never queries in the request path:

- a refresh runs a **fixed list of 49 HogQL queries**, 52 on the first pass of
  each UTC day, one at a time (`lib/traffic.ts`, `lib/bench-audience.ts`), and
  writes a snapshot; pages read the snapshot;
- the scheduler (`instrumentation.ts`) refreshes every `REFRESH_MINUTES`
  (default 15): **196 queries per hour, 8 % of the organisation's budget**;
- the Refresh button is refused for 5 minutes after any refresh;
- a local budget (`POSTHOG_HOURLY_BUDGET`, default 500 per rolling hour) is a
  second guard; a 429 or an exhausted budget stops the batch, the sections that
  did not run keep their previous values, and the next scheduled refresh
  retries.

A section that fails keeps its previous value and shows its error in the
header, so an upstream blip never blanks the dashboard.

## Run locally

```bash
cd crm
pnpm install --ignore-workspace
cp .env.example .env.local   # fill CRM_PASSWORD, CRM_SESSION_SECRET, POSTHOG_*, optionally DUNE_API_KEY
set -a; source .env.local; set +a
SNAPSHOT_DIR=.snapshots pnpm refresh   # one refresh from the CLI
SNAPSHOT_DIR=.snapshots pnpm dev       # http://localhost:3210
pnpm test && pnpm typecheck
```

## Deploy (Railway)

The service is `ocb-crm` in the Railway project `Dashboard OpenChainBench`,
built from `crm/Dockerfile`, with a volume mounted at `/data` for the snapshot
and its history.

```bash
cd crm
railway link            # project Dashboard OpenChainBench, service ocb-crm
railway up --detach     # uploads this directory, builds the Dockerfile
railway logs
```

**That recipe only works from the main checkout, not from a worktree.**
`railway up` walks up to the repository root and uploads that, so from a
worktree it sends the whole repository; Railpack then finds the repo-root
`pnpm-workspace.yaml`, ignores `crm/Dockerfile` entirely, and the build dies on
`pnpm install --frozen-lockfile` with `ERROR packages field missing or empty`
(deployment `e4cbecc6`, 2026-09-30). What gets uploaded is what decides the
builder, so the fix is to make `crm/` the root of the upload by copying it
somewhere that is not a repository:

```bash
rsync -a --exclude node_modules --exclude .next --exclude .snapshots \
  --exclude .env.local crm/ /tmp/crm-deploy/
cd /tmp/crm-deploy
railway up --ci --service ocb-crm \
  --project bab1e866-89a4-4aa7-a1d7-c461869c71bd --environment production
```

`--ci` streams the build and exits, which is how you see which builder ran:
`[build 6/6] RUN pnpm build` means the Dockerfile was used. `--project` requires
`--environment` alongside it. Confirm with `railway deployment list --service
ocb-crm`, because a failed deploy leaves the previous container serving: the
dashboard keeps working and the failure looks like nothing happened. The
refresh line in `railway logs` names the section count, which is the cheapest
proof the new build is live.

Variables (Railway service settings): `CRM_PASSWORD`, `CRM_SESSION_SECRET`, `POSTHOG_PERSONAL_API_KEY`,
`POSTHOG_PROJECT_ID`, `VERCEL_API_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID`, optionally
`DUNE_API_KEY`, `BENCH_AUDIENCE_TOKEN`, `POSTHOG_HOURLY_BUDGET`, `REFRESH_MINUTES`. `SNAPSHOT_DIR=/data` and `PORT`
are set on the service.

The three `VERCEL_*` variables feed the bot and agent section, which reads Vercel
Observability rather than PostHog. PostHog cannot answer that question: its SDK is
client-side JavaScript and the server capture covers three routes, two of them cached,
so a crawler reading an ISR-cached page is invisible to it. Without the variables the
section says so and every other section is unaffected. See `lib/vercel-obs.ts`.

## Sessions

The cookie is `nonce.expiry.signature`, signed with `CRM_SESSION_SECRET` (random,
not the password, so a leaked cookie gives nothing to brute force) and valid
only while its nonce is listed in `/data/sessions.json`: logout revokes it,
rotating either variable logs everyone out. Login attempts are limited to 10
per client per 15 minutes. The password needs 12 characters or more, the
secret 16.

Module state (snapshot cache, refresh mutex, PostHog budget, login counters)
lives on `globalThis` and the snapshot file is re-read whenever its mtime
moves: Next bundles `instrumentation.ts` and the routes in different layers,
and each layer gets its own module instance otherwise.

## Bench audience endpoint

`GET /api/bench-audience` gives a program the audience of every live bench, as
JSON, from the snapshot. It needs `Authorization: Bearer <BENCH_AUDIENCE_TOKEN>`:
that token opens no other address, and a CRM session does not open this one.
Without the variable, or under 32 characters, it answers 503.

- One row per bench of the site's `feed.json`: views, visitors and copies over
  7 and 30 full days, today left out, and over the same length before
  (`Prev`). A visitor of several pages of one bench counts once.
- A view is one address opened in one visit (PostHog session): reloading it or
  changing its tabs and filters adds nothing. The CRM pages count every page
  view event, so their figures are higher.
- `0` means counted and nothing found, `null` means unknown. A source that
  failed, has no row for any live bench or is older than 24 h is `unavailable`
  and its figures are `null`; `benches` is `null` when the live list is.
- `countedOn`, on `views` and `copies`, is the UTC day of the refresh that
  counted them: the periods end the day before. It is `null` when the source is
  `unavailable`, and can differ between the two after a failed refresh.
- `onlineSince` is the later of the feed date and the first view measured in
  production, `null` without a view. `Prev` figures are `null` unless the bench
  was online before that period began.
- PostHog records a view of any address, a "not found" page included. Someone
  who opens a bench's address before it is live sets `firstViewOn` too early,
  and a `Prev` figure can then cover only part of its period.
- Days are UTC. The PostHog project has to be set to UTC as well, or part of
  today can enter the counts.
- Nothing else leaves: no path, title, search, referrer or error text.

## X figures

On X, open `x.com/i/account_analytics` in English, Overview tab, and download
the file. Import it on the X page, unedited. No X API and no token is involved.

- Every imported day is kept in `/data/x-days.json`, apart from the snapshot:
  a refresh never touches it. X can export about one year again if it is lost.
- For a day present in several files, the file downloaded last wins, whatever
  the import order. The download time is the file's modification time as given
  by the browser, so a tool that resets it weakens this rule.
- A day that was not over at midnight UTC when the file was downloaded is shown
  as partial until a later file completes it. X does not document when it
  closes a day; UTC is an assumption.
- A file with any problem is refused whole. "Undo last import" goes back one
  import, for instance after a file from another account. A file that changes no
  figure does not count as an import, even downloaded again later: it can only
  complete a partial day, and undo still applies to the import before it.
- When `x-days.json` is unreadable, the page says so and blocks imports. The
  Railway logs name the problem; repair the file or move it away.

## Adding a metric

1. Add a query to `QUERIES` in `lib/traffic.ts` and its mapping in
   `loadTrafficSection`; the refresh budget grows by one query per hour.
2. Extend the `Traffic` type, render it on a page.
3. `pnpm test`: the query test checks every query stays scoped to
   `$pageview` on the production host.

Non-PostHog sources go in `lib/ocb.ts` (or their own module) and get a
`step()` in `lib/snapshot.ts`.



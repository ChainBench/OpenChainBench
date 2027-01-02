import { afterAll, describe, expect, mock, test } from "bun:test";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { THEMES } from "@/lib/share-card/theme";
import { perpFeesBoard, perpFeesRow } from "@/test/benchmark";
import { decodePng, type Pixels } from "@/test/png";
import { quietConsole } from "@/test/quiet-console";
import type {
  Benchmark,
  LedgerColumn,
  MetricPanel,
  ProviderResult,
} from "@/types/benchmark";

const RENDER_TIMEOUT_MS = 20_000;
const EMPTY = "No measured value yet";
const TEMPLATES = ["ranking", "leaderboard", "snapshot", "headline", "compare"];

let board = perpFeesBoard();
let filteredDataExists = true;
let drawn: ReactElement | null = null;
let failure: Error | null = null;

const actualData = { ...(await import("@/data/benchmarks")) };
const actualOg = { ...(await import("@/lib/og-response")) };
mock.module("@/data/benchmarks", () => ({
  ...actualData,
  getBenchmark: async (_: string, filters = {}) =>
    Object.keys(filters).length === 0 || filteredDataExists ? board : undefined,
}));
mock.module("@/lib/og-response", () => ({
  ogResponse: (...args: Parameters<typeof actualOg.ogResponse>) => {
    if (failure) throw failure;
    drawn = args[0];
    return actualOg.ogResponse(...args);
  },
}));
afterAll(() => mock.restore());

const { GET } = await import("./route");

let clients = 0;

async function send(query: Record<string, string>): Promise<Response> {
  clients += 1;
  return GET(
    new Request(`http://localhost/share-card?${new URLSearchParams(query)}`, {
      headers: { "x-vercel-forwarded-for": `client-${clients}` },
    }),
    { params: Promise.resolve({ slug: "perp-fees" }) },
  );
}

async function request(query: Record<string, string>): Promise<Response> {
  const res = await send(query);
  expect(res.status).toBe(200);
  return res;
}

async function png(query: Record<string, string>): Promise<Buffer> {
  return Buffer.from(await (await request(query)).arrayBuffer());
}

async function markup(
  query: Record<string, string>,
  over: Partial<Benchmark>,
): Promise<string> {
  board = perpFeesBoard(over);
  await request(query);
  if (!drawn) throw new Error("no card was drawn");
  return renderToStaticMarkup(drawn);
}

async function text(
  template: string,
  over: Partial<Benchmark>,
  query: Record<string, string> = {},
): Promise<string> {
  const html = await markup({ template, ...query }, over);
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

function row(
  slug: string,
  p50: number,
  over: Partial<ProviderResult> = {},
): ProviderResult {
  return { ...perpFeesRow(slug, "dex", p50), availability: "live", ...over };
}

const panel = (over: Partial<MetricPanel> = {}): MetricPanel => ({
  id: "fee",
  label: "effective fee",
  metric: "fee",
  unit: "bps",
  higherIsBetter: false,
  values: { v1: 4, v2: 5 },
  ...over,
});

const withP99 = (r: ProviderResult, p99: number) => ({
  ...r,
  ms: { ...r.ms, p99 },
});

const flatSeries = (rows: ProviderResult[]) => ({
  regions: {},
  series24h: Object.fromEntries(
    rows.map((r) => [r.slug, [r.ms.p50, r.ms.p50, r.ms.p50]]),
  ),
});

function withSeries(
  results: ProviderResult[],
  over: Partial<Benchmark> = {},
): Partial<Benchmark> {
  return { results, extras: flatSeries(results), ...over };
}

type Area = { left: number; right: number; top: number; bottom: number };

function colors(image: Pixels, area: Area): Set<string> {
  const found = new Set<string>();
  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) found.add(image.colorAt(x, y));
  }
  return found;
}

describe("the image", () => {
  test(
    "cards rendered at the same time keep their own theme",
    async () => {
      board = perpFeesBoard({
        results: [row("lighter", 1), row("hyperliquid", 5)],
      });
      const light = await png({ theme: "light" });
      const dark = await png({ theme: "dark" });
      expect(light.equals(dark)).toBe(false);

      const together = await Promise.all([
        png({ theme: "light" }),
        png({ theme: "dark" }),
      ]);

      expect(together[0].equals(light)).toBe(true);
      expect(together[1].equals(dark)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  test.each([
    [{}, 1200, 630],
    [{ size: "1600x900" }, 1600, 900],
    [{ size: "9000x9000" }, 1200, 630],
  ] satisfies [Record<string, string>, number, number][])(
    "%o is drawn at %i by %i",
    async (query, width, height) => {
      board = perpFeesBoard({ results: [row("v1", 1)] });
      const image = decodePng(await png(query));
      expect([image.width, image.height]).toEqual([width, height]);
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(TEMPLATES)(
    "a crowded %s card keeps its margins and its footer clear",
    async (template) => {
      const results = Array.from({ length: 24 }, (_, i) =>
        withP99(
          row(`v${i}`, 8_999_000 - i * 137_000, {
            name: `Kraken proof of reserves attestation on mainnet ${i}`,
          }),
          9_751_000,
        ),
      );
      board = perpFeesBoard(
        withSeries(results, {
          title:
            "Perp DEX liquidation rate: 30 days of liquidated notional over traded notional, ".repeat(
              2,
            ),
          metric:
            "liquidated notional over thirty days of traded notional on every listed market",
          unit: "count",
          higherIsBetter: true,
          ledgerColumns: [
            { label: "Free allowance", slot: "p50" },
            { label: "Most generous workload", slot: "p99" },
          ],
        }),
      );
      const image = decodePng(await png({ template }));

      const paper = new Set([THEMES.light.paper]);
      expect(
        colors(image, { left: 0, right: 64, top: 0, bottom: 630 }),
      ).toEqual(paper);
      expect(
        colors(image, { left: 1136, right: 1200, top: 0, bottom: 630 }),
      ).toEqual(paper);
      expect(
        colors(image, { left: 0, right: 1200, top: 540, bottom: 553 }),
      ).toEqual(paper);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "the snapshot draws the line of a provider at zero",
    async () => {
      const results = [row("clean", 0), row("noisy", 60), row("worse", 71)];
      board = perpFeesBoard(
        withSeries(results, { unit: "count", zeroIsAValue: true }),
      );
      const image = decodePng(await png({ template: "snapshot" }));

      const chart = { left: 300, right: 800, top: 230, bottom: 540 };
      expect(colors(image, chart)).toContain(THEMES.light.accent);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a black logo shows on the dark card",
    async () => {
      board = perpFeesBoard({ results: [row("lighter", 5)] });
      const image = decodePng(
        await png({ template: "headline", theme: "dark" }),
      );

      const logo = { left: 66, right: 123, top: 200, bottom: 320 };
      expect(colors(image, logo)).toContain("#ffffff");
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a JPEG logo named .png is embedded as a JPEG",
    async () => {
      const html = await markup(
        { template: "headline" },
        { results: [row("axiom", 5)] },
      );
      expect(html).toContain("data:image/jpeg;base64,");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("the title", () => {
  const results = [row("v1", 100), row("v2", 300)];
  const claim = "v1 posts the lowest all-in cost at 1.00%";

  test.each(["ranking", "leaderboard", "snapshot"])(
    "the %s card names the leader and its figure",
    async (template) => {
      expect(await text(template, withSeries(results))).toContain(claim);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a snapshot without the leader claims nothing about it",
    async () => {
      const card = await text("snapshot", withSeries(results), {
        providers: "v2",
      });
      expect(card).not.toContain("lowest");
      expect(card).toContain("Perp fees");
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a metric panel keeps the benchmark's title and names the panel",
    async () => {
      const card = await text(
        "ranking",
        {
          results,
          metricPanels: [panel()],
        },
        { view: "fee" },
      );
      expect(card).not.toContain("lowest");
      expect(card).toContain("Perp fees Effective fee");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each([
    ["a ratio", [100, 300], {}, "v1 leads v2 by 3×"],
    [
      "a ratio, higher is better",
      [100, 300],
      { higherIsBetter: true },
      "v2 leads v1 by 3×",
    ],
    ["a close ratio", [100, 104], {}, "v1 leads v2 by 1.04×"],
    ["a tie", [100, 100], {}, "v1 and v2 are tied at 1.00%"],
    [
      "a gap from zero",
      [0, 71],
      { unit: "count", zeroIsAValue: true },
      "v1 leads v2 by 71",
    ],
  ] satisfies [string, number[], Partial<Benchmark>, string][])(
    "the compare card states %s",
    async (_, [a, b], over, title) => {
      const card = await text(
        "compare",
        { results: [row("v1", a), row("v2", b)], ...over },
        { a: "v1", b: "v2" },
      );
      expect(card).toContain(title);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "the compare card declares no winner against an unranked provider",
    async () => {
      const results = [
        row("v1", 100),
        row("v2", 300),
        row("v3", 50, { unrankedLabel: "Provisional" }),
      ];
      const card = await text("compare", { results }, { a: "v1", b: "v3" });
      expect(card).toContain("v1 vs v3");
      expect(card).toContain("Provisional");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("the figures", () => {
  const spread = [row("v1", 50), row("v2", 60)].map((r) => withP99(r, 80));
  const headlineColumn = (label: string): LedgerColumn[] => [
    { label, slot: "p50" },
    { label: "p99", slot: "p99" },
  ];

  test.each(TEMPLATES)(
    "the %s card says median only where the headline is one",
    async (template) => {
      const card = (over: Partial<Benchmark>) =>
        text(template, withSeries(spread, over));

      expect(
        await card({ ledgerColumns: headlineColumn("Warm price p50") }),
      ).toContain("median (p50)");
      expect(await card({ valueKind: "median" })).toContain("median (p50)");
      expect(
        await card({ ledgerColumns: headlineColumn("Revenue") }),
      ).not.toContain("median");
      expect(await card({ unit: "bps" })).not.toContain("median");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(["ranking", "headline", "compare"])(
    "the %s card captions the p99 slot the way the bench's table does",
    async (template) => {
      const results = [row("v1", 50), row("v2", 60)].map((r) => withP99(r, 37));
      const card = (columns: LedgerColumn[]) =>
        text(template, {
          unit: "usd",
          ledgerColumns: [{ label: "Revenue", slot: "p50" }, ...columns],
          results,
        });

      const perUser = await card([
        { label: "$ / user", slot: "p99", unit: "count" },
      ]);
      expect(perUser).toContain("$ / user");
      expect(perUser).toContain(" 37 ");
      expect(await card([])).not.toContain("37");
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a bench with one figure per product prints no p99",
    async () => {
      const card = await text("ranking", {
        unit: "ms",
        results: [row("v1", 50), row("v2", 60)],
      });
      expect(card).not.toContain("p99");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(["ranking", "leaderboard", "headline", "compare"])(
    "the %s card ranks a measured zero only where zero is a value",
    async (template) => {
      const results = [row("v1", 29), row("v2", 71), row("clean", 0)];
      const card = (zeroIsAValue: boolean) =>
        text(template, { unit: "count", results, zeroIsAValue });

      expect(await card(true)).toContain("clean");
      expect(await card(false)).not.toContain("clean");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each([
    ["the best", [100, 300, 400], {}, "v1", "The lowest of 3 ranked"],
    [
      "the best, higher is better",
      [400, 300, 100],
      { higherIsBetter: true },
      "v1",
      "The highest of 3 ranked",
    ],
    [
      "a tie",
      [100, 100, 400],
      {},
      "v2",
      "Tied with 1 other for the lowest of 3 ranked",
    ],
    [
      "a follower",
      [100, 300, 400],
      {},
      "v2",
      "#2 of 3 ranked providers · lowest: 1.00%, v1",
    ],
  ] satisfies [string, number[], Partial<Benchmark>, string, string][])(
    "the headline card places %s",
    async (_, p50s, over, provider, place) => {
      const results = p50s.map((p50, i) => row(`v${i + 1}`, p50));
      expect(
        await text("headline", { results, ...over }, { provider }),
      ).toContain(place);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a provider below the success floor is listed last without a rank",
    async () => {
      const results = [
        row("flaky", 10, { successRate: 20 }),
        row("v1", 100),
        row("v2", 300),
      ];
      const card = await text("leaderboard", { results });
      expect(card).toMatch(
        /1 \S+ v1 1\.00% 2 \S+ v2 3\.00% – \S+ flaky 0\.10%/,
      );
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("the slice", () => {
  const results = [row("v1", 100), row("v2", 300)];
  const sliced = withSeries(results, {
    metric: "Cost to buy XMR for $1,000",
    aggregateFilters: { chain: "ETH", kind: "buy", bucket: "1000" },
    dimensions: {
      chain: [
        { value: "ETH", label: "ETH" },
        { value: "BTC", label: "BTC" },
      ],
      kind: [
        { value: "buy", label: "Buy XMR" },
        { value: "sell", label: "Sell XMR" },
      ],
      bucket: [
        { value: "1000", label: "$1,000" },
        { value: "25", label: "$25" },
      ],
    },
    feesRemovable: true,
  });

  test.each(TEMPLATES)(
    "the %s card prints the one it draws",
    async (template) => {
      expect(await text(template, sliced)).toContain("ETH · Buy XMR · $1,000");
      expect(await text(template, sliced, { chain: "BTC" })).toContain(
        "BTC · Buy XMR · $1,000",
      );
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a filter without data prints the default one",
    async () => {
      filteredDataExists = false;
      try {
        const card = await text("ranking", sliced, { chain: "BTC" });
        expect(card).toContain("ETH");
        expect(card).not.toContain("BTC");
      } finally {
        filteredDataExists = true;
      }
    },
    RENDER_TIMEOUT_MS,
  );

  test.each([
    [{ kind: "sell" }, "Sell XMR"],
    [{ bucket: "25" }, "$25"],
    [{ fees: "removed" }, "Fees removed"],
  ] satisfies [Record<string, string>, string][])(
    "%o names no leader",
    async (query, label) => {
      const card = await text("ranking", sliced, query);
      expect(card).toContain(label);
      expect(card).not.toContain("lowest");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(["ranking", "headline", "compare"])(
    "the %s card drops a metric written for another one",
    async (template) => {
      const metric = "to buy XMR for $1,000";
      const other = (query: Record<string, string>) =>
        text(template, sliced, query);
      expect(await other({ kind: "sell" })).not.toContain(metric);
      expect(await other({ bucket: "25" })).not.toContain(metric);
      expect(await text("headline", sliced, { bucket: "1000" })).toContain(
        metric,
      );
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a kind the figures pool is named only once it is chosen",
    async () => {
      const wallets = withSeries(results, {
        dimensions: {
          kind: [
            { value: "eoa", label: "EOA" },
            { value: "contract", label: "Contract" },
          ],
        },
      });
      expect(await text("ranking", wallets)).not.toContain("EOA");

      const chosen = await text("ranking", wallets, { kind: "eoa" });
      expect(chosen).toContain("EOA");
      expect(chosen).toContain("v1 posts the lowest");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each([
    ["every kind pooled", { value: "eoa", label: "EOA" }, true],
    ["an All option", { value: "all", label: "All kinds" }, true],
    ["one kind under all", { value: "all", label: "Dapp frontend" }, false],
  ])(
    "another kind than %s keeps the metric only if it named none",
    async (_, first, kept) => {
      const kind = [first, { value: "contract", label: "Contract" }];
      const card = await text(
        "ranking",
        withSeries(results, { dimensions: { kind } }),
        { kind: "contract" },
      );
      expect(card.includes("All-in cost Contract")).toBe(kept);
      expect(card).toContain("Contract");
      expect(card).not.toContain("lowest");
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a metric panel prints the options its query selects",
    async () => {
      const card = await text(
        "ranking",
        { ...sliced, metricPanels: [panel({ metric: 'fee{chain="ETH"}' })] },
        { view: "fee" },
      );
      expect(card).toContain("ETH");
      expect(card).not.toContain("Buy XMR");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("a metric panel", () => {
  const results = [row("v1", 50), row("v2", 60)].map((r) => withP99(r, 37));
  const over = withSeries(results, {
    metricPanels: [panel({ seriesByProvider: { v1: [4, 4], v2: [5, 5] } })],
  });

  test.each(TEMPLATES)(
    "the %s card leaves out the main metric's window and p99",
    async (template) => {
      expect(await text(template, over)).toContain("24h");

      const card = await text(template, over, { view: "fee" });
      expect(card).toMatch(/effective fee/i);
      expect(card).not.toMatch(/24h|average|p99|0\.37%/);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "without a history draws no line of the main metric",
    async () => {
      const bare = { ...over, metricPanels: [panel()] };
      expect(await text("snapshot", bare, { view: "fee" })).toContain(EMPTY);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "kept out of the page's tabs is not a view",
    async () => {
      const hidden = { ...over, metricPanels: [panel({ tab: false })] };
      expect(await text("ranking", hidden, { view: "fee" })).toContain(
        "v1 posts the lowest all-in cost",
      );
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("the field", () => {
  const field = (count: number) =>
    Array.from({ length: count }, (_, i) => row(`v${i}`, 100 + i * 10));
  const flaky = row("flaky", 10, { successRate: 20 });

  test.each([
    ["ranking", 12, {}, "Top 10 of 12 ranked providers"],
    ["leaderboard", 24, {}, "Top 20 of 24 ranked providers"],
    ["snapshot", 14, {}, "Top 12 of 14 ranked providers"],
    ["snapshot", 14, { providers: "v0,v1" }, "2 of 15 providers, selected"],
  ] satisfies [string, number, Record<string, string>, string][])(
    "the %s card of %i providers says which are on it, with %o",
    async (template, count, query, note) => {
      const results = [...field(count), flaky];
      expect(await text(template, withSeries(results), query)).toContain(note);
      expect(await text(template, withSeries(field(3)))).not.toContain(
        " of 3 ",
      );
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "the snapshot finds the best of a long selection wherever they are listed",
    async () => {
      const results = Array.from({ length: 40 }, (_, i) =>
        row(`provider-with-a-rather-long-slug-${i}`, 100 + i * 10, {
          name: `P${i}`,
        }),
      );
      const providers = results
        .slice(1)
        .map((r) => r.slug)
        .reverse()
        .join(",");
      const card = await text("snapshot", withSeries(results), { providers });
      expect(card).toContain("12 of 40 providers, selected");
      expect(card).toContain(" P1 ");
      expect(card).not.toContain(" P13 ");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(["ranking", "leaderboard", "snapshot"])(
    "the %s card says why a provider is not ranked",
    async (template) => {
      const results = [row("v1", 100), flaky];
      const reason = "Measured, not ranked: success rate below the 50 % floor";
      expect(await text(template, withSeries(results))).toContain(reason);
      expect(
        await text(template, withSeries(results.slice(0, 1))),
      ).not.toContain("not ranked");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(TEMPLATES)(
    "the %s card leaves out an unavailable provider at zero",
    async (template) => {
      const results = [
        row("v1", 29),
        row("silent", 0, { availability: "unavailable" }),
      ];
      const card = await text(
        template,
        withSeries(results, { unit: "count", zeroIsAValue: true }),
      );
      expect(card).toContain("v1");
      expect(card).not.toContain("silent");
    },
    RENDER_TIMEOUT_MS,
  );

  test.each(TEMPLATES)(
    "the %s card of an empty board says so",
    async (template) => {
      const card = await text(template, {});
      expect(card).toContain(EMPTY);
      expect(card).not.toContain("p99");
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "the snapshot keeps its log scale beside a zero",
    async () => {
      const card = (...p50s: number[]) =>
        text(
          "snapshot",
          withSeries(
            p50s.map((p50, i) => row(`v${i}`, p50)),
            { unit: "count", zeroIsAValue: true },
          ),
        );
      expect(await card(0, 1, 200)).toContain("log scale");
      expect(await card(60, 71)).not.toContain("log scale");
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "the snapshot prints no tick twice",
    async () => {
      const results = [row("v1", 304), row("v2", 307)];
      const card = await text("snapshot", withSeries(results, { unit: "ms" }));
      expect(card.match(/305 ms/g)).toHaveLength(1);
    },
    RENDER_TIMEOUT_MS,
  );

  test(
    "a duel is coloured only when both are ranked and printed apart",
    async () => {
      const duel = async (b: number, rival: Partial<ProviderResult> = {}) => {
        const over = {
          unit: "ms",
          results: [row("v1", 304.2), row("v2", b, rival)],
        } satisfies Partial<Benchmark>;
        const query = { template: "compare", a: "v1", b: "v2" };
        const words = await text("compare", over, query);
        const image = decodePng(await png(query));
        const panes = { left: 66, right: 1134, top: 240, bottom: 535 };
        return {
          words,
          accented: colors(image, panes).has(THEMES.light.accent),
        };
      };
      const tie = await duel(304.4);
      expect(tie.words).toContain("v1 and v2 are tied at 304 ms");
      expect(tie.words).not.toContain("#2");
      expect(tie.accented).toBe(false);
      expect((await duel(350)).accented).toBe(true);
      const unranked = await duel(350, { unrankedLabel: "Provisional" });
      expect(unranked.accented).toBe(false);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe("a failed render", () => {
  const { errors } = quietConsole();

  test(
    "keeps its reason in the log",
    async () => {
      failure = new Error("unreadable font");
      const res = await send({}).finally(() => {
        failure = null;
      });
      expect(res.status).toBe(500);
      expect(await res.text()).toBe("render_error");
      expect(String(errors().mock.calls)).toContain("unreadable font");
    },
    RENDER_TIMEOUT_MS,
  );
});

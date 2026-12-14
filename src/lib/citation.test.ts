import { describe, expect, test } from "bun:test";
import { leader, fieldValue, rankedCandidates, leaderNames, headlineParts, notRankedHeading, notRankedReason } from "./citation";
import { publicEndpointRows } from "@/components/public-endpoints-section";
import { renderTemplate } from "@/lib/bench-template";
import { rankProviders } from "@/lib/providers";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

function r(
  slug: string,
  name: string,
  p50: number,
  successRate: number | null = 100,
): ProviderResult {
  return {
    slug,
    name,
    ms: { p50, p90: p50, p99: p50, mean: p50 },
    successRate,
    availability: "live",
  };
}

function bench(results: ProviderResult[]): Benchmark {
  return {
    slug: "test",
    number: "001",
    title: "Test bench",
    subtitle: "",
    lastRunAt: "2026-07-14T00:00:00.000Z",
    status: "live",
    editorialStatus: "live",
    sampleSize: 100,
    abstract: "",
    metric: "Latency",
    unit: "ms",
    higherIsBetter: false,
    category: "RPCs",
    results,
    findings: [],
    methodology: [],
    source: "",
    extras: { series24h: {}, regions: {} },
  };
}

describe("citation reliability threshold", () => {
  test("leader excludes providers with success rate below 50 percent", () => {
    // Owlracle scenario: technically most accurate (lowest p50 gap) but
    // fails 93 percent of calls. Etherscan should win despite a higher p50.
    const b = bench([
      r("owlracle", "Owlracle", 0.001, 6.48),
      r("etherscan", "Etherscan", 1.0, 95.7),
      r("publicnode", "PublicNode", 1.5, 99.99),
    ]);
    const top = leader(b);
    expect(top?.slug).toBe("etherscan");
    expect(top?.value).toBe(1.0);
  });

  test("fieldValue reflects the reliability-filtered leader", () => {
    const b = bench([
      r("owlracle", "Owlracle", 0.001, 6.48),
      r("etherscan", "Etherscan", 1.0, 95.7),
    ]);
    expect(fieldValue(b)).toBe(1.0);
  });

  test("falls back to the full live pool when every provider is unreliable", () => {
    // Bench in a totally degraded state: rather than vanishing from
    // downstream surfaces, surface the least-bad provider so readers
    // still see a live number with the caveats their spec already
    // documents.
    const b = bench([
      r("a", "A", 5, 20),
      r("b", "B", 10, 30),
    ]);
    const top = leader(b);
    expect(top?.slug).toBe("a");
  });

  test("providers with the default 100 percent success rate pass through", () => {
    // Freshness / gauge-only benches never emit a `success` query;
    // the loader defaults to 100 percent, so the guard is inert.
    const b = bench([r("a", "A", 100), r("b", "B", 200)]);
    expect(leader(b)?.slug).toBe("a");
  });

  test("higher-is-better ranks the correct reliable leader", () => {
    const b = bench([
      r("high-but-flaky", "Flaky", 999, 10),
      r("modest-reliable", "Reliable", 50, 100),
      r("mid-reliable", "Mid", 80, 100),
    ]);
    b.higherIsBetter = true;
    // higherIsBetter=true reverses sort so the biggest p50 wins.
    // Flaky wins on raw value but is filtered out; Mid (80) wins the
    // reliable pool.
    expect(leader(b)?.slug).toBe("mid-reliable");
  });

  test("rankedCandidates[0] matches leader for the same bench", () => {
    // Locks the invariant that downstream surfaces (/api/stat rankings,
    // llm-context, MCP resource) can share `rankedCandidates` with
    // `leader()` and never emit a document where the "leader" field
    // contradicts the first entry of the "rankings" list.
    const b = bench([
      r("owlracle", "Owlracle", 0.001, 6.48),
      r("etherscan", "Etherscan", 1.0, 95.7),
      r("publicnode", "PublicNode", 1.5, 99.99),
    ]);
    const top = leader(b);
    const ranks = rankedCandidates(b);
    expect(top?.slug).toBe(ranks[0].slug);
    expect(top?.value).toBe(ranks[0].ms.p50);
  });
});

describe("a row without a success figure", () => {
  const row = (slug: string, p50: number, successRate: number | null) => ({
    ...r(slug, slug, p50, successRate),
    endpoint: `https://${slug}.example`,
  });
  test.each<[string, ProviderResult[], string]>([
    ["does not lead a bench that measures success", [row("fast", 1, null), row("slow", 2, 99)], "slow"],
    ["leads a bench that measures none", [row("fast", 1, null), row("slow", 2, null)], "fast"],
    [
      "leads when only a silent row has a figure",
      [row("fast", 1, null), row("slow", 2, null), row("silent", 3, 1)],
      "fast",
    ],
    [
      "leads when only a placeholder row has a figure",
      [row("fast", 1, null), row("slow", 2, null), { ...row("dead", 3, 99), availability: "unavailable" }],
      "fast",
    ],
    [
      "leads when only an undersized row has a figure",
      [row("fast", 1, null), row("slow", 2, null), { ...row("tiny", 3, 99), dataConfidence: "insufficient" }],
      "fast",
    ],
    [
      "leads when only an unranked row has a figure",
      [row("fast", 1, null), row("slow", 2, null), { ...row("unserved", 3, 100), unrankedLabel: "Not served" }],
      "fast",
    ],
  ])("%s", (_, rows, want) => {
    const b = { ...bench(rows), slug: "abc-rpc", title: "Fastest free Abc RPC", expectedN: 100 };
    expect(leader(b)?.slug).toBe(want);
    expect(publicEndpointRows(b)[0].slug).toBe(want);
  });

  const chain = (rows: ProviderResult[]) => ({ ...bench(rows), slug: "abc-rpc", title: "Fastest free Abc RPC" });

  const belowFloor = [
    row("fast", 1, null),
    row("low", 2, 30),
    { ...row("off", 3, null), unrankedLabel: "Not served" },
    row("silent", 0.5, 2),
    { ...row("unserved", 0.7, 99), unrankedLabel: "Not served" },
  ];

  test("is not the fallback leader below the floor", () => {
    const b = bench(belowFloor);
    expect(leader(b)?.slug).toBe("low");
    expect(renderTemplate("{{best_name}}", b)).toBe("low");
    expect(rankProviders(b)[0].slug).toBe("low");
    expect(publicEndpointRows(b).map((x) => x.slug)[0]).toBe("low");
  });

  test("is not the fallback pick on a leaderless chain page", () => {
    const b = chain(belowFloor);
    expect(headlineParts(b).rest).toEndWith(
      "No Abc endpoint was measured above the 50 % success floor in the last 24h; 1 endpoint has no success figure.",
    );
    expect(headlineParts(chain([row("low", 2, 30)])).rest).toEndWith(
      "No Abc endpoint answered above the 50 % success floor in the last 24h.",
    );
  });

  test.each([
    ["b2-rpc", "Fastest free B² Network RPC, live no-key endpoint latency", "B² Network"],
    ["xpla-rpc", "CONX (ex-XPLA) RPC endpoints: free public URLs", "CONX (ex-XPLA)"],
  ])("%s names no leader below the floor", (slug, title, label) => {
    const b = { ...bench([row("low", 2, 30)]), slug, title };
    expect(leader(b)).toBeNull();
    expect(headlineParts(b).rest).toEndWith(`No ${label} endpoint answered above the 50 % success floor in the last 24h.`);
  });

  test("shares a heading with unavailable rows", () => {
    const off = { ...row("off", 3, 99), availability: "unavailable" as const };
    expect(notRankedHeading([row("fast", 1, null), off])).toBe("Not ranked: no success figure or currently unavailable");
    expect(notRankedHeading([row("fast", 1, null)])).toBe("Measured, not ranked: no success figure");
  });

  test("names a thin sample before a low success rate", () => {
    const thin = { ...row("thin", 1, 30), unrankedLabel: "Provisional" };
    expect(notRankedReason(thin)).toBe("sample below the ranking floor");
    expect(notRankedHeading([thin])).toBe("Measured, not ranked: sample below the ranking floor");
  });

  test("is counted apart in a chain headline", () => {
    const one = chain([row("fast", 1, null), row("ok", 2, 99)]);
    expect(headlineParts(one).claim).toContain("measured above the 50 % success floor (1 other has no success figure)");
    const two = chain([row("fast", 1, null), row("a", 2, 99), row("b", 3, 98), row("c", 4, 30)]);
    expect(headlineParts(two).claim).toContain("above the 50 % success floor (4 listed, 1 without a success figure)");
  });
});

import { headlineSentence, citationQuote, benchPath, nonHeadlineTier } from "./citation";

describe("citation, access tiers", () => {
  const tiers = [
    { value: "public", label: "Public, no key" },
    { value: "keyed", label: "API key" },
  ];
  const rpc = (results: ProviderResult[]): Benchmark => ({
    ...bench(results),
    slug: "robinhood-rpc",
    title: "Robinhood Chain RPC endpoints: free public URLs and API-key providers by latency",
    dimensions: { tier: tiers },
  });

  test("the headline cohort keeps the clean URL and the free public wording", () => {
    const b = rpc([{ ...r("publicnode", "PublicNode", 40), tier: "public" }, { ...r("drpc", "dRPC", 55), tier: "public" }]);
    expect(nonHeadlineTier(b)).toBeNull();
    expect(benchPath(b)).toBe("/benchmarks/robinhood-rpc");
    expect(headlineSentence(b)).toContain("free public Robinhood Chain RPC endpoints");
  });

  test("the keyed variant names its cohort and links its tab", () => {
    const b = rpc([
      { ...r("chainstack", "Chainstack", 3), tier: "keyed" },
      { ...r("alchemy", "Alchemy", 9), tier: "keyed" },
      { ...r("quicknode", "Quicknode", 12), tier: "keyed" },
    ]);
    expect(nonHeadlineTier(b)).toBe("keyed");
    expect(benchPath(b)).toBe("/benchmarks/robinhood-rpc#tier=keyed");
    const sentence = headlineSentence(b);
    expect(sentence).toContain("of the 3 private (API-key) Robinhood Chain RPC endpoints measured");
    expect(sentence).not.toContain("free public");
    expect(citationQuote(b, "https://openchainbench.com")).toContain(
      "https://openchainbench.com/benchmarks/robinhood-rpc#tier=keyed",
    );
  });
});

import { cohortSummaries } from "./citation";

describe("cohortSummaries", () => {
  test("one record per cohort, headline first, each ranked apart with its own URL and gate", () => {
    const b: Benchmark = {
      ...bench([{ ...r("publicnode", "PublicNode", 40), tier: "public" }, { ...r("drpc", "dRPC", 55), tier: "public" }]),
      slug: "base-rpc",
      title: "Base RPC endpoints: free public URLs and private API-key providers by latency",
      dimensions: { tier: [{ value: "public", label: "Public, no key" }, { value: "keyed", label: "Private, API key" }] },
      tierResults: {
        keyed: [
          r("alchemy", "Alchemy", 38),
          r("quicknode", "Quicknode", 29),
          { ...r("chainstack", "Chainstack", 20), successRate: 30 },
        ],
      },
    };
    const cohorts = cohortSummaries(b, "https://openchainbench.com");
    expect(cohorts.map((c) => [c.tier, c.headline, c.url])).toEqual([
      ["public", true, "https://openchainbench.com/benchmarks/base-rpc"],
      ["keyed", false, "https://openchainbench.com/benchmarks/base-rpc#tier=keyed"],
    ]);
    expect(cohorts[0].leader?.name).toBe("PublicNode");
    // Chainstack at 30 % success never leads the private cohort.
    expect(cohorts[1].leader?.name).toBe("Quicknode");
    expect(cohorts[1].rankings.map((x) => x.slug)).toEqual(["quicknode", "alchemy"]);
    expect(cohorts[1].sentence).toContain("private (API-key) Base RPC endpoints");
    expect(cohorts[1].api).toBe("https://openchainbench.com/api/stat/base-rpc?tier=keyed");
  });

  test("empty on a bench without tiers", () => {
    expect(cohortSummaries(bench([r("a", "A", 1)]), "https://x")).toEqual([]);
  });

  // rpc-cost, 2026-10-22: the dedicated cohort is `ranked: false` in the
  // spec and on its product pages, and /api/stat still crowned Dwellir
  // Unlimited "across 6 ranked providers".
  test("a cohort declared ranked: false keeps its rows and names no leader", () => {
    const b: Benchmark = {
      ...bench([{ ...r("blockmachine", "Blockmachine", 25), tier: "usage" }]),
      slug: "rpc-cost",
      title: "Cheapest RPC provider",
      dimensions: { tier: [{ value: "usage", label: "Billed per request" }, { value: "dedicated", label: "Dedicated capacity", ranked: false }] },
      tierResults: { dedicated: [r("dwellir-unlimited", "Dwellir Unlimited", 119), r("zeeve", "Zeeve", 149)] },
    };
    const [usage, dedicated] = cohortSummaries(b, "https://openchainbench.com");
    expect(usage.leader?.slug).toBe("blockmachine");
    expect(dedicated.leader).toBeNull();
    expect(dedicated.rankings).toEqual([]);
    expect(dedicated.measured).toBe(2);
    expect(dedicated.sentence).toContain("none is ranked");
  });
});

describe("headline ties", () => {
  // rpc-reliability, 2026-09-22: Tenderly, Flashbots, Base and Arbitrum all
  // sat at 0 incidents and the sentence read "Tenderly posts the lowest
  // reliability incidents at 0", which claims a ranking over three providers
  // that did exactly as well.
  function counts(results: ProviderResult[]): Benchmark {
    return { ...bench(results), metric: "Reliability incidents", unit: "count" };
  }

  test("names every provider sharing the top value instead of crowning one", () => {
    const s = headlineSentence(
      counts([r("tenderly", "Tenderly", 0), r("flashbots", "Flashbots", 0), r("base", "Base", 0), r("optimism", "Optimism", 1)]),
    );
    expect(s).toContain("Tenderly, Flashbots and Base");
    expect(s).toContain("tied at 0");
  });

  test("two tied providers read as a pair", () => {
    const s = headlineSentence(counts([r("a", "Alpha", 0), r("b", "Bravo", 0), r("c", "Cee", 3)]));
    expect(s).toContain("Alpha and Bravo");
  });

  test("a unique top value keeps the single-leader wording", () => {
    const s = headlineSentence(counts([r("a", "Alpha", 0), r("b", "Bravo", 2)]));
    expect(s).toContain("Alpha posts the lowest");
    expect(s).not.toContain("tied at");
  });

  test("a higher-is-better tie says all lead", () => {
    const b = { ...counts([r("a", "Alpha", 9), r("b", "Bravo", 9)]), higherIsBetter: true };
    // Two tied providers read "both", three or more "all" (audit 2026-09-22).
    expect(headlineSentence(b)).toContain("Alpha and Bravo both lead on");
    expect(leaderNames(b)).toEqual(["Alpha", "Bravo"]);
    expect(headlineSentence(b)).not.toContain(b.title);
  });
});

describe("all-zero leaderboard", () => {
  test("a board where every ranked value is 0 has no leader", () => {
    // Hyperliquid builder fees, 2026-09-24 14:46 UTC: the feed went to 0 for
    // all 104 frontends and the headline crowned "Phantom (tied) at $0".
    const b = { ...bench([r("phantom", "Phantom", 0), r("axiom", "Axiom", 0), r("fomo", "FOMO", 0)]), higherIsBetter: true, unit: "usd" as const };
    expect(leader(b)).toBeNull();
  });

  test("a single zero row among live rows still ranks", () => {
    const b = bench([r("a", "A", 0), r("b", "B", 2), r("c", "C", 5)]);
    expect(leader(b)?.slug).toBe("a");
  });
});

describe("citation, a headline measured on a slice", () => {
  const cost = (dimensions: Benchmark["dimensions"]): Benchmark => ({
    ...bench([r("blockpi", "BlockPI", 29.5), r("alchemy", "Alchemy", 125)]),
    slug: "rpc-cost",
    metric: "Monthly cost",
    unit: "usd",
    dimensions,
  });

  test("names the slice when the default view is one", () => {
    // rpc-cost's headline holds for one of fifteen cells, and this sentence
    // is what /api/stat, /api/citable and llms.txt hand to an answer engine.
    // Leaving the slice out published the single "cheapest" the page's own
    // intro says cannot be honest.
    const b = cost({
      kind: [{ value: "all", label: "Dapp frontend" }, { value: "trace", label: "Trace and debug" }],
      bucket: [{ value: "all", label: "10M requests/mo" }, { value: "100m", label: "100M requests/mo" }],
      venue: [{ value: "all", label: "Cheapest paid plan" }, { value: "free", label: "Free tier" }],
    });
    const s = headlineSentence(b);
    expect(s).toContain("Dapp frontend");
    expect(s).toContain("10M requests/mo");
    expect(s).toContain("Cheapest paid plan");
  });

  test("stays silent when the default view is a real aggregate", () => {
    // Naming "All chains" would be noise on every latency bench.
    const b = cost({
      chain: [{ value: "all", label: "All chains" }, { value: "solana", label: "Solana" }],
    });
    expect(headlineSentence(b)).not.toContain("measured on");
  });
});

import { viewHeadlineSentence, viewLabels } from "./citation";

describe("a kind or bucket view names itself", () => {
  // /api/stat/server-wallet-cost?kind=bot&bucket=large said "Circle posts
  // the lowest monthly cost for 10,000 AI agents at $0": the bot's figure
  // under the headline cell's metric (2026-10-30).
  const b: Benchmark = {
    ...bench([r("circle", "Circle", 0), r("thirdweb", "thirdweb", 438)]),
    metric: "Monthly cost for 10,000 AI agents",
    unit: "usd",
    ledgerReliability: false,
    pricedFromList: true,
    dimensions: {
      kind: [
        { value: "all", label: "AI agents, 50 transactions each" },
        { value: "bot", label: "Trading bot, 20 wallets" },
      ],
      bucket: [
        { value: "all", label: "Medium size" },
        { value: "large", label: "Large size" },
      ],
    },
  } as Benchmark;

  test("the labels come from the tabs", () => {
    expect(viewLabels(b, { kind: "bot", bucket: "large" })).toEqual(["Trading bot, 20 wallets", "Large size"]);
    expect(viewLabels(b, {})).toEqual([]);
  });

  test("the sentence names the view, not the headline metric", () => {
    const s = viewHeadlineSentence(b, viewLabels(b, { kind: "bot", bucket: "large" }));
    expect(s).toContain("Trading bot, 20 wallets, Large size view");
    expect(s).not.toContain("10,000 AI agents");
    expect(s).toContain("from published list prices");
  });

  test("a bench not priced from a list is not called a list price", () => {
    const measured: Benchmark = { ...b, pricedFromList: undefined };
    const view = viewLabels(measured, { kind: "bot", bucket: "large" });
    const s = viewHeadlineSentence(measured, view);
    expect(s).not.toContain("list prices");
  });
});

describe("WebSocket race headline", () => {
  test("a share-of-first-pushes race quotes the leader's share, not a lag", () => {
    const b: Benchmark = {
      ...bench([r("quicknode", "Quicknode", 62), r("getblock", "GetBlock", 31), r("dwellir", "Dwellir", 0)]),
      slug: "ethereum-rpc-ws",
      title: "Fastest private Ethereum WebSocket push, per-block race across keyed RPC providers",
      unit: "pct",
      higherIsBetter: true,
      zeroIsAValue: true,
    };
    const { claim, rest } = headlineParts(b);
    expect(claim).toContain("Quicknode pushes the most Ethereum blocks first over WebSocket, 62");
    expect(claim).toContain("GetBlock follows at 31");
    expect(claim).not.toContain("ms");
    expect(rest).toBe("(24h) across 3 ranked providers.");
  });
});

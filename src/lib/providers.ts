/**
 * Provider aggregator. Walks every loaded benchmark, collects each
 * provider's appearances and their result on that bench, and ranks them.
 *
 * Output is what powers /providers/[slug] and the embeddable badge API.
 * No YAML files are read here. providers are inferred from the live
 * benchmark catalogue, so the page set stays in sync with whatever the
 * harnesses are emitting.
 */

import { cache } from "react";
import { unstable_cache } from "next/cache";
import { getBenchmark, getBenchmarksSafe } from "@/data/benchmarks";
import { loadProvidersFromBlob } from "@/lib/bench-blob";
import { isHexAddressSlug } from "@/lib/slug-shape";
import { defaultViewLabel } from "@/lib/bench-view";
import { raceShareOf } from "@/lib/format";
import { sharedRank } from "@/lib/shared-rank";

export { isHexAddressSlug };
import { loadSpecsUncached } from "@/lib/materialize/load";
import { DEV_ONLY_BENCH_SLUGS, IS_PRODUCTION, REMOVED_BENCH_SLUGS } from "@/lib/removed-benches";
import { citationCandidates, fallbackCandidates } from "@/lib/citation";
import { readBestPerChain } from "@/lib/per-chain-contract";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

/**
 * Slug consolidation for /products. When the same brand or asset appears
 * under multiple slugs across benches (e.g. helius vs helius-sender,
 * ethereum vs eth-usd oracle pair, avalanche vs avalanche-official RPC),
 * we collapse their appearances into one canonical entry so the products
 * leaderboard reads cleanly.
 *
 * Mirrors the logo-manifest ALIASES set, plus the registry `parent` field
 * on sub-products. Kept inline here (not derived from the registry) so the
 * aggregator never has to read the registry at build time.
 */
const PRODUCT_ALIASES: Record<string, string> = {
  // Bench 284 rows → the lab that makes the model. The arena runs most models
  // twice, once fed numeric data and once fed an image, so eight bench rows
  // are four models from four labs. The modality split is the experiment and
  // stays on the bench page; a product page for "grok 4 vision" separate from
  // "grok 4 chart" would be two pages about one model. Both fold here, and
  // /products/xai shows the pair.
  "gpt-52-chart": "openai",
  "gpt-52-vision": "openai",
  "opus-45-chart": "anthropic",
  "sonnet-45-vision": "anthropic",
  "gemini-3-pro-chart": "google-deepmind",
  "gemini-3-pro-vision": "google-deepmind",
  "grok-4-chart": "xai",
  "grok-4-vision": "xai",

  // Sub-products → parent brand
  "helius-sender": "helius",
  "publicnode-feehistory": "publicnode",
  // Arc publishes a keyless Quicknode endpoint under its own domain; the
  // product page is Quicknode's.
  "arc-quicknode": "quicknode",
  // The cold-start cohort added on 2026-10-08 is the keyed vendors measured on
  // a connection that is never reused. Each `-cold` slug built its own product
  // page: indexable duplicates of the real provider, with no description and
  // no official link, because the registry has no entry for them. They are a
  // measurement arm, not a product. Folding them here collapses their bench
  // appearances onto the vendor's page and leaves one page per vendor, which
  // also restores parity with the logo-manifest ALIASES entries they already
  // have.
  //
  // Every vendor in the cold tier needs a line here, and adding one to the
  // tier without it is silent: /products/dwellir-cold shipped to production as
  // a 200 with the same title as /products/dwellir and a sitemap entry, while
  // the original four redirected. Keep this list in step with the
  // `tier: keyed-cold` blocks in the `-rpc` specs.
  // Bench 313 measures every aggregator at two sell timings, and the
  // schema makes tier a partition of providers, so the second timing is
  // a second row per vendor. Without these each `-same-block` slug
  // builds its own /products page carrying the vendor's title, which is
  // what the cold tier did before its aliases landed.
  "kyberswap-same-block": "kyberswap",
  "paraswap-same-block": "paraswap",
  "lifi-same-block": "lifi",
  "trnch-same-block": "trnch",
  "alchemy-cold": "alchemy",
  "chainstack-cold": "chainstack",
  "getblock-cold": "getblock",
  "quicknode-cold": "quicknode",
  "dwellir-cold": "dwellir",
  "helius-cold": "helius",
  "fluxrpc-cold": "fluxrpc",
  "blockmachine-cold": "blockmachine",
  "holosol-cold": "holosol",
  // Willow's keyed rows (harnesses/rpc-keyed-latency config.go says why the slug differs).
  willowkeyed: "willow",
  "willowkeyed-cold": "willow",
  // The heavy-call arm, added 2026-11-03: the same endpoints measured on a
  // Multicall3 of fifty state reads. A measurement arm, not a product, and
  // the same rule as the cold tier above: without a line here each slug
  // builds its own /products page, duplicating the vendor's.
  "alchemy-heavy": "alchemy",
  "chainstack-heavy": "chainstack",
  "getblock-heavy": "getblock",
  "quicknode-heavy": "quicknode",
  "dwellir-heavy": "dwellir",
  "blockmachine-heavy": "blockmachine",
  "holosol-heavy": "holosol",
  "willowkeyed-heavy": "willow",
  "validationcloud-cold": "validationcloud",
  // The cost benches 282 and 283 priced Validation Cloud under its hyphenated
  // slug while the RPC cohort uses the one-word one, which built two product
  // pages for one vendor: one with its latency, one with its price.
  "validation-cloud": "validationcloud",
  // Bench 282 prices each vendor's flat-rate or dedicated offer in its own
  // cohort under its own slug. That is a plan, not a product: each slug built
  // a /products page beside the vendor's, with one bench appearance.
  "getblock-dedicated": "getblock",
  "chainstack-dedicated": "chainstack",
  "dwellir-unlimited": "dwellir",
  "quicknode-flat-rate": "quicknode",
  "helius-dedicated": "helius",
  // Vertex wound down on Arbitrum; the team's venue is Nado on Ink and the
  // cohort row moved with it on 2026-09-22.
  vertex: "nado",
  // Nova is one company with two slugs: "nova-markets" (its Hyperliquid
  // frontend page, which has the logo) and "nova" (the perp cohort's
  // provider slug, benches 041 and 116). The product page already 308s
  // nova -> nova-markets (#3157), but without this alias getProviders still
  // listed "nova" as a product, so the sitemap published a redirecting URL
  // and the prod deploy's sitemap smoke failed on it (2026-10-22).
  nova: "nova-markets",
  // TON → Gram rebrand (June 2026). Stale inbound references to slug
  // "ton" resolve to canonical "gram" so older links, search hits, and
  // any external citation that still says ton/Toncoin lands on the
  // correct page.
  ton: "gram",
  // Hyperliquid builder leaderboards publish a short slug while the
  // registry key carries the domain. Without these, /hyperliquid/tuleep
  // and /perp/tuleep 308 into a 404 — and "tuleep" is the single largest
  // query on the property (273 impressions, position 8.31, zero clicks,
  // 90 days to 2026-09-19).
  tuleep: "tuleep-trade",
  // tuleep.trade rebranded to Proliquid (tuleep.trade 301s to
  // www.proliquid.xyz); the slug stays for its label and history.
  proliquid: "tuleep-trade",
  "mass-money": "mass-dot-money",
  // Chain official RPC → chain brand
  "arbitrum-official": "arbitrum",
  "avalanche-official": "avalanche",
  "base-official": "base",
  "optimism-official": "optimism",
  // Solana chain-official RPC collapses to the Solana chain brand.
  // Legacy slugs `solana-official` (rpc-capabilities) and `solana-labs`
  // (ws-head-latency) resolve to the same canonical entry so old inbound
  // links keep working while the harnesses re-emit under provider="solana".
  "solana-official": "solana",
  "solana-labs": "solana",
  // Polkadot's "official" endpoint is Parity-operated, so the product
  // page for the endpoint slug collapses to the Parity brand rather
  // than a synthetic "Polkadot Foundation RPC" entry (there is no such
  // separate operator).
  "polkadot-official": "parity",
  // Bench 041 and the perp AMM share bench label the GMX V2 venue
  // "gmx-v2"; every other perp bench and the product page use "gmx".
  // One brand, one product page, one compare entry.
  "gmx-v2": "gmx",
  // trade.xyz is the xyz HIP-3 deployer: one product page (xyz) for the
  // deployers bench and the perp cohort row (trade-xyz).
  "trade-xyz": "xyz",
  // Bench 268 measured the Binance Wallet swap as "binance-wallet" for a
  // day (2026-09-18); the row and the product page are "binance".
  "binance-wallet": "binance",
  "kraken-por": "kraken",
  // Oracle pair → underlying chain / asset
  "eth-usd": "ethereum",
  "sol-usd": "solana",
  "bnb-usd": "bnb",
  "avax-usd": "avalanche",
  "btc-usd": "bitcoin",
  "xrp-usd": "xrp",
  "ada-usd": "cardano",
  "doge-usd": "dogecoin",
  "link-usd": "chainlink",
  "matic-usd": "polygon",
};

/**
 * Display name for a canonical slug when the canonical itself has no own
 * bench appearance (e.g. bitcoin shows up only via the BTC/USD oracle
 * pair). Falls back to title-case of the slug for anything not listed.
 */
const CANONICAL_NAMES: Record<string, string> = {
  // Bench 284 labs. Title-casing the slug would render "Openai", "Xai" and
  // "Google Deepmind" in every H1, breadcrumb and OG card.
  openai: "OpenAI",
  anthropic: "Anthropic",
  "google-deepmind": "Google DeepMind",
  xai: "xAI",

  bitcoin: "Bitcoin",
  ethereum: "Ethereum",
  solana: "Solana",
  bnb: "BNB",
  avalanche: "Avalanche",
  xrp: "XRP",
  cardano: "Cardano",
  dogecoin: "Dogecoin",
  chainlink: "Chainlink",
  polygon: "Polygon",
  helius: "Helius",
  publicnode: "PublicNode",
  thyme: "Thyme Gate",
  arbitrum: "Arbitrum",
  base: "Base",
  optimism: "Optimism",
  polkadot: "Polkadot",
  parity: "Parity",
  onfinality: "OnFinality",
  dwellir: "Dwellir",
  // NFT bench 040 providers — explicit brand casing.
  opensea: "OpenSea",
  // Other brand casings frequently referenced.
  geckoterminal: "GeckoTerminal",
  coinpaprika: "CoinPaprika",
  coingecko: "CoinGecko",
  coinstats: "CoinStats",
  "btb-finance": "BTB Finance",
  // Gram (formerly Toncoin). Without explicit casing, the title-case
  // fallback would render the slug-renamed entry as "Gram" already, but
  // the API surface for TonAPI (the provider, NOT the chain) keeps its
  // brand casing.
  gram: "Gram",
  tonapi: "TonAPI",
  // Gains (formerly gains.trade / Gains Network, rebranded 2026-09).
  // Blobs materialized before the rename still carry the old name on
  // some appearances; the override wins over every one of them.
  gains: "Gains",
  // Perp venues whose spec name equals the title-cased slug: without an
  // entry here the "upgrade a fallback name" rule below let the token
  // valuation benches rename them to their ticker (HYPE, LIT, ASTER, DIME)
  // on /products and every compare page (audit 2026-09-21).
  hyperliquid: "Hyperliquid",
  lighter: "Lighter",
  aster: "Aster",
  paradex: "Paradex",
  extended: "Extended",
  ondo: "Ondo Perps",
  // Brand casings the title-case fallback butchers ("Drpc", "Usdc",
  // "Meowrpc" — SEO audit 2026-07-08). Profiles built from bench specs
  // now inherit the spec's provider `name` field, but canonicalize() is
  // also called with a bare slug (compare hub labels, OG images, search
  // index) where no spec name is in scope, so the map stays the source
  // of truth for these. Casing matches the bench spec `name` fields.
  "feel-cash": "Feel.cash",
  hyperpodium: "HyperPodium",
  drpc: "dRPC",
  "1rpc": "1RPC",
  meowrpc: "MeowRPC",
  blockvectra: "BlockVectra",
  usdc: "USDC",
  usdt: "USDT",
  pyusd: "Paxos PYUSD",
  usdg: "Paxos USDG",
  usdp: "Paxos USDP",
  dai: "DAI",
  usde: "USDe",
  fdusd: "FDUSD",
  dydx: "dYdX",
  okx: "OKX",
  gmx: "GMX",
  grvt: "GRVT",
  cctp: "CCTP",
  lifi: "LI.FI",
  debridge: "deBridge",
  zksync: "zkSync Era",
  "near-intents": "NEAR Intents",
  edgex: "edgeX",
  sui: "Sui",
  fomo: "FOMO",
  "fomo-mobula": "FOMO \u00b7 Mobula",
  "pump-fun": "pump.fun",
  "pump-bridge": "Pump Bridge",
  // Camel-cased by its own site and docs. titleCaseSlug would render it
  // "Blockmachine" on every surface that titles a product from this table.
  blockmachine: "BlockMachine",
  blockreq: "BlockReq",
};

const lookup = (table: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

function titleCaseSlug(s: string): string {
  return s
    .split(/[-_]/)
    .map((w) => (w.length === 0 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Resolves a slug to its canonical (slug, display name) pair. */
export function canonicalize(slug: string): { slug: string; name: string } {
  const lc = slug.toLowerCase();
  const canon = lookup(PRODUCT_ALIASES, lc) ?? lc;
  return { slug: canon, name: lookup(CANONICAL_NAMES, canon) ?? titleCaseSlug(canon) };
}

/** Display name for a profile, in priority order:
 *   1. CANONICAL_NAMES override (editorial, wins over everything).
 *   2. The bench spec's provider `name` field — specs carry proper
 *      brand casing (dRPC, 1RPC, USDC, dYdX v4) while the old
 *      title-case fallback rendered "Drpc" / "Usdc" in every title,
 *      H1, breadcrumb, and OG surface (SEO audit 2026-07-08). Only
 *      trusted when the result's own slug IS the canonical slug; an
 *      aliased sub-product (helius-sender) must not rename its parent.
 *   3. Title-cased slug, last resort. */
function profileDisplayName(
  canonSlug: string,
  r: ProviderResult,
): string {
  const override = lookup(CANONICAL_NAMES, canonSlug);
  if (override) return override;
  if (r.slug.toLowerCase() === canonSlug && r.name) return r.name;
  return titleCaseSlug(canonSlug);
}

/** Number of distinct benches a provider appears on. A provider in both
 *  cohorts of one tier-dimensioned bench (Quicknode on arc-rpc: public
 *  row and keyed row) has two appearances there and must count it once
 *  (release review 2026-09-24). */
/** Distinct benchmarks on which the provider ranks first.
 *
 *  `wins` deliberately counts one per chain led, so a provider topping four
 *  chain tabs of one bench earns four. That is the right basis for ranking
 *  the products index, and the wrong one for a sentence ending "of N
 *  benchmarks": the two halves then count different things, and on
 *  2026-10-07 the FOMO card read "#1 on 23 of 11 benchmarks".
 *
 *  It had been true enough while the trading benches carried no chain axis
 *  and one win meant one bench. Seven chain tabs landed on four of them that
 *  afternoon and the numerator multiplied while the denominator did not.
 *
 *  Use this wherever the denominator is benchmarks. Use `wins` where the
 *  question is how many leaderboards a provider tops, chains included. */
export function benchesLedCount(
  appearances: readonly {
    benchmark: { slug: string };
    rank?: number | null;
    rankPerChain?: Record<string, { rank: number }> | undefined;
  }[],
): number {
  return new Set(
    appearances
      // Led in the aggregate view, or on at least one chain. rankPerChain is
      // populated only for chains the provider leads, so a non-empty record
      // is itself the claim. Counting the bench once either way is the point.
      .filter((a) => a.rank === 1 || Object.keys(a.rankPerChain ?? {}).length > 0)
      .map((a) => a.benchmark.slug),
  ).size;
}

export function distinctBenchCount(appearances: readonly { benchmark: { slug: string } }[]): number {
  return new Set(appearances.map((a) => a.benchmark.slug)).size;
}

export type ProviderAppearance = {
  benchmark: Pick<
    Benchmark,
    | "slug"
    | "title"
    | "subtitle"
    | "category"
    | "metric"
    | "unit"
    | "higherIsBetter"
    | "status"
    | "lastRunAt"
    | "hasDistribution"
    | "window"
    | "valueKind"
  > & {
    /** Chain dimension values from the spec, when present. Stored on the
     *  appearance so /products/[slug] can render chain-aware chips without
     *  re-loading the full benchmark. Mirrors `benchmark.dimensions.chain`. */
    chainDimensions?: { value: string; label: string }[];
    /** Per-chain leader stash for the bench, when computed by spec.ts.
     *  Same shape as `Benchmark.bestPerChain` — included here so consumers
     *  can compute per-chain rank for this provider without a full bench
     *  re-fetch. */
    bestPerChain?: Record<string, ProviderResult>;
    /** Region dimension values from the spec, when present. Mirrors
     *  `benchmark.dimensions.region`. */
    regionDimensions?: { value: string; label: string }[];
    /** The default slice of a bench ranked per profile, volume or plan
     *  band ("Consumer app, 5 transactions a user · 10,000 users"), from
     *  defaultViewLabel. Empty or absent on every other bench. */
    defaultView?: string;
    /** The chain the bench pins its headline to (`aggregate_filters.chain`),
     *  so a provider with no figure there can say where it IS measured
     *  instead of "data warming up" (see off-pin-coverage.ts). */
    pinnedChain?: string;
    /** Exact per-cell rankings from the bench's `rank_matrix_query`
     *  (key = `<chain>|<region>`, "all" for an undeclared dimension or a
     *  derived marginal). When present this is the authoritative source
     *  for scoped leadership claims — per-chain ranks built from
     *  cross-region averages hide region-restricted leaders. */
    cellRanks?: Benchmark["cellRanks"];
  };
  result: ProviderResult;
  rank: number;
  totalRanked: number;
  /** Access cohort this appearance was ranked in, when it is not the
   *  bench's headline cohort (a keyed RPC provider on a chain page whose
   *  default view is the public cohort). `rank` / `totalRanked` are then
   *  within that cohort and the bench link needs `?tier=<value>`. */
  tier?: string;
  /** The cohort is published but never ranked (spec tier `ranked: false`):
   *  show the figure, never a rank. */
  unrankedCohort?: boolean;
  /** The bench treats 0 as a real figure ($0 for a free endpoint). */
  zeroIsAValue?: boolean;
  /** On a race bench (spec `race_leader`) the provider's share of wins and
   *  the share panel's label ("First to push"). The p50 there is the lag
   *  behind the first arrival, so the winner reads ~0 ms by construction
   *  and a product page must show this figure instead. */
  raceShare?: { share: number; label: string };
  /** Per-chain leadership for this provider on this bench. Populated only
   *  for chains this provider *leads*, so `rank` is always 1 and an absent
   *  key means "does not lead here", never "ranked lower here". Key = chain
   *  slug (matching dimensions.chain[].value). `totalRanked` is how many
   *  providers were measured on that chain, or 0 when that set is unknown.
   *  Renderers fall back to the aggregate `rank` when this is empty. */
  rankPerChain?: Record<string, { rank: number; totalRanked: number }>;
};

export type ProviderProfile = {
  slug: string;
  name: string;
  type?: ProviderResult["type"];
  appearances: ProviderAppearance[];
  /** Total count of #1 finishes credited to this provider. Counting rule:
   *  - For benches WITHOUT chain dimensions: 1 win per aggregate #1.
   *  - For benches WITH chain dimensions: 1 win per chain led (so a
   *    Solana-only provider that leads on Solana earns +1 per such bench
   *    rather than free credits from biased cross-chain aggregates). See
   *    the inline rule comment in getProviders() for the rationale. */
  wins: number;
  /** Categories the provider appears in. used for the index page filter. */
  categories: Benchmark["category"][];
  /** Aggregate per-chain leadership across all benches. Key = chain slug,
   *  value = number of benches the provider leads on that chain. Empty
   *  record when the provider hasn't led on any chain. Useful for sort
   *  /filter ("show all #1 on Solana") on the products index. */
  chainWins?: Record<string, number>;
};

function raceShareField(b: Benchmark, slug: string): { raceShare?: { share: number; label: string } } {
  const rs = raceShareOf(b, slug);
  return rs ? { raceShare: rs } : {};
}

export function rankProviders(b: Benchmark): ProviderResult[] {
  // Drives the /products hub `wins` count and per-chain leadership
  // chips. Shares the reliability + insufficient-sample filters with
  // `leader()` (citation.ts) so a provider that is filtered from the
  // bench headline never gets credited as a bench winner on its
  // product page. Falls back to `fallbackCandidates` when every
  // candidate is filtered so a totally degraded bench still surfaces
  // a best-of-bad-options ranking.
  const pool = citationCandidates(b);
  const live = pool.length > 0 ? pool : fallbackCandidates(b);
  return [...live].sort((a, c) =>
    b.higherIsBetter ? c.ms.p50 - a.ms.p50 : a.ms.p50 - c.ms.p50,
  );
}

function sharedRanksBySlug(ranked: ProviderResult[]): Map<string, number> {
  const values = ranked.map((r) => r.ms.p50);
  return new Map(ranked.map((r, idx) => [r.slug.toLowerCase(), sharedRank(values, idx)]));
}

/**
 * Compute per-chain leadership for a bench. Bench must declare
 * `dimensions.chain` and have a non-empty `bestPerChain` for anything to be
 * recorded.
 *
 * Leaders only, deliberately. spec.ts stashes the *leader* per chain (one
 * extra Prom roundtrip per chain), and that is the only per-chain fact we
 * actually hold. An earlier version also emitted ranks for non-leaders by
 * reusing the unfiltered aggregate order shifted by one slot; those chips
 * rendered as "#3 on Solana" while being the provider's *global* rank with a
 * chain label stuck on it, identical across every chain of the bench. That
 * reads as a measurement and is not one, so it is gone: a provider now gets a
 * chip for a chain only when it leads that chain.
 *
 * `totalRanked` is the number of providers actually measured on the chain,
 * taken from `providersPerChain`. It is 0 when the bench has not stashed that
 * set (older cached entries), and renderers must then omit the denominator
 * rather than substitute the global count.
 */
function rankPerChainForBench(
  b: Benchmark,
): Record<string, Map<string, { rank: number; totalRanked: number }>> {
  const out: Record<string, Map<string, { rank: number; totalRanked: number }>> = {};
  const bestPerChain = readBestPerChain(b);
  if (!bestPerChain || !b.dimensions?.chain) return out;
  const liveSorted = rankProviders(b);
  if (liveSorted.length === 0) return out;
  // Set of provider slugs that returned data per chain, populated by
  // spec.ts. When present, we restrict per-chain ranks to that set so
  // a Solana-only provider doesn't get a phantom chip on Base/BNB.
  // Falls back to "everyone on the aggregate list" only when the bench
  // hasn't stashed this — e.g. older cached entries from a v3 deploy.
  const providersPerChain = (b as { providersPerChain?: Record<string, string[]> })
    .providersPerChain;
  for (const chain of b.dimensions.chain) {
    if (chain.value === "all") continue;
    const leader = bestPerChain[chain.value];
    if (!leader) continue;
    const presentSet = providersPerChain?.[chain.value]
      ? new Set(providersPerChain[chain.value].map((s) => s.toLowerCase()))
      : undefined;
    // Only claim a denominator when we know who was measured on this
    // chain; scoped.length over the global list would be a different
    // number wearing the same label.
    const totalRanked = presentSet
      ? liveSorted.filter((r) => presentSet.has(r.slug.toLowerCase())).length
      : 0;
    const perProvider = new Map<string, { rank: number; totalRanked: number }>();
    perProvider.set(leader.slug.toLowerCase(), { rank: 1, totalRanked });
    out[chain.value] = perProvider;
  }
  return out;
}

function pinnedChainOf(b: Benchmark): string | undefined {
  const pinned = (b.aggregateFilters as { chain?: unknown } | undefined)?.chain;
  return typeof pinned === "string" && pinned !== "all" ? pinned : undefined;
}

async function buildProviders(): Promise<ProviderProfile[]> {
  const benches = await getBenchmarksSafe();
  return buildProvidersFromBenches(benches);
}

/**
 * Pure index build: every provider profile derived from a bench list.
 * Exported so the materialize worker can publish the same index as a
 * blob (providers.json) and the site can read it instead of re-ranking
 * 224 benches on every render. Keep this free of request-scoped state.
 */
export function buildProvidersFromBenches(benches: Benchmark[]): ProviderProfile[] {
  const byKey = new Map<string, ProviderProfile>();

  for (const b of benches) {
    // Walk every result in the spec (live or draft). For live benches we
    // also rank them so the first-place provider gets a +1 win. For
    // drafts we still register the provider so the /providers index
    // doesn't disappear when an upstream harness is temporarily down
    // (which would otherwise hide ~80% of products locally).
    const ranked = b.status === "live" ? rankProviders(b) : [];
    const rankBySlug = sharedRanksBySlug(ranked);
    const total = ranked.length;

    // Per-chain ranks (soft signal — see rankPerChainForBench notes).
    // Empty record when the bench has no chain dimensions or no
    // bestPerChain data this cycle.
    const perChainRanks = b.status === "live" ? rankPerChainForBench(b) : {};
    const benchBestPerChain = readBestPerChain(b);
    const hasChainDimensions =
      (b.dimensions?.chain?.filter((c) => c.value !== "all").length ?? 0) > 0;

    b.results.forEach((r) => {
      const canon = canonicalize(r.slug);
      const key = canon.slug;
      const existing = byKey.get(key);
      // Ranking is per-bench, so look up the rank by the result's own
      // slug (the bench knows it under its original name), not the
      // canonical key.
      const rank = rankBySlug.get(r.slug.toLowerCase()) ?? 0;
      const isRanked = rank > 0;
      // Collect per-chain rank for this provider on this bench (if any).
      const rankPerChain: Record<string, { rank: number; totalRanked: number }> = {};
      for (const [chain, perProvider] of Object.entries(perChainRanks)) {
        const entry = perProvider.get(r.slug.toLowerCase());
        if (entry) rankPerChain[chain] = entry;
      }
      const hasPerChain = Object.keys(rankPerChain).length > 0;

      // Wins rule (documented):
      //   - A "win" credit is one #1 finish.
      //   - When the bench declares NO chain dimensions, a provider earns
      //     +1 win iff they are #1 on the unfiltered aggregate. Pre-existing
      //     semantics, untouched.
      //   - When the bench DOES declare chain dimensions, the unfiltered
      //     aggregate is chain-mix biased (a Solana-only provider can
      //     mechanically beat the field). We don't credit a win for the
      //     aggregate #1 here. Instead, we credit +1 win for EACH chain
      //     this provider leads on (per bestPerChain). This makes the
      //     wins count reflect real chain-scoped #1 finishes, not biased
      //     cross-chain rolling totals.
      let winsEarned = 0;
      if (hasChainDimensions) {
        for (const entry of Object.values(rankPerChain)) {
          if (entry.rank === 1) winsEarned += 1;
        }
      } else if (rank === 1) {
        winsEarned = 1;
      }

      const appearance: ProviderAppearance = {
        benchmark: {
          slug: b.slug,
          title: b.title,
          subtitle: b.subtitle,
          category: b.category,
          metric: b.metric,
          unit: b.unit,
          higherIsBetter: b.higherIsBetter,
          status: b.status,
          lastRunAt: b.lastRunAt,
          hasDistribution: b.hasDistribution,
          window: b.window,
          valueKind: b.valueKind,
          chainDimensions: b.dimensions?.chain,
          bestPerChain: benchBestPerChain,
          regionDimensions: b.dimensions?.region,
          defaultView: defaultViewLabel(b),
          pinnedChain: pinnedChainOf(b),
          cellRanks: b.cellRanks,
        },
        result: r,
        rank,
        totalRanked: total,
        ...(hasPerChain ? { rankPerChain } : {}),
        ...(isRanked && b.zeroIsAValue ? { zeroIsAValue: true } : {}),
        ...raceShareField(b, r.slug),
      };
      // Collect chain-leadership tally so the profile can surface
      // "Solana leader on 3 benches" etc.
      const chainsLed: string[] = [];
      for (const [chain, entry] of Object.entries(rankPerChain)) {
        if (entry.rank === 1) chainsLed.push(chain);
      }

      if (existing) {
        existing.appearances.push(appearance);
        if (!existing.categories.includes(b.category)) {
          existing.categories.push(b.category);
        }
        existing.wins += winsEarned;
        if (!existing.type && r.type) existing.type = r.type;
        // Upgrade a title-case fallback name the moment any appearance
        // supplies a proper spec name (first appearance can come from
        // an alias, which never carries the canonical brand casing).
        if (existing.name === titleCaseSlug(key)) {
          const better = profileDisplayName(key, r);
          if (better !== existing.name) existing.name = better;
        }
        if (chainsLed.length > 0) {
          existing.chainWins = existing.chainWins ?? {};
          for (const c of chainsLed) {
            existing.chainWins[c] = (existing.chainWins[c] ?? 0) + 1;
          }
        }
      } else {
        byKey.set(key, {
          slug: canon.slug,
          name: profileDisplayName(canon.slug, r),
          type: r.type,
          appearances: [appearance],
          wins: winsEarned,
          categories: [b.category],
          ...(chainsLed.length > 0
            ? {
                chainWins: Object.fromEntries(
                  chainsLed.map((c) => [c, 1] as const),
                ),
              }
            : {}),
        });
      }
    });

    // Other access cohorts of a tier-dimensioned bench (the keyed RPC
    // providers behind the Endpoints selector). Each cohort is ranked on
    // its own, exactly as its tab renders it; a #1 there is a win like
    // any aggregate #1 on a bench without chain dimensions. The
    // `benchmark` block is the same object as the headline appearances
    // (the providers blob dedupes it per bench slug, first one wins);
    // consumers key off `tier` to ignore its cellRanks / bestPerChain,
    // which describe the headline cohort only.
    for (const [tier, rows] of Object.entries(b.tierResults ?? {})) {
      // Same reliability gate as the headline cohort (rankProviders). A
      // cohort the spec declares `ranked: false` takes no rank at all:
      // bench 282's free public endpoints were "#1 of 1" on their product
      // page, with a shareable badge, under a methodology that says they
      // are never ranked (audit 2026-10-16).
      const unrankedCohort =
        b.dimensions?.tier?.find((t) => t.value === tier)?.ranked === false;
      const cohortRanked =
        b.status === "live" && !unrankedCohort ? rankProviders({ ...b, results: rows }) : [];
      const cohortRankBySlug = sharedRanksBySlug(cohortRanked);
      for (const r of rows) {
        const canon = canonicalize(r.slug);
        const key = canon.slug;
        const existing = byKey.get(key);
        const rank = cohortRankBySlug.get(r.slug.toLowerCase()) ?? 0;
        const winsEarned = rank === 1 ? 1 : 0;
        const appearance: ProviderAppearance = {
          benchmark: {
            slug: b.slug,
            title: b.title,
            subtitle: b.subtitle,
            category: b.category,
            metric: b.metric,
            unit: b.unit,
            higherIsBetter: b.higherIsBetter,
            status: b.status,
            lastRunAt: b.lastRunAt,
            hasDistribution: b.hasDistribution,
            window: b.window,
            valueKind: b.valueKind,
            chainDimensions: b.dimensions?.chain,
            bestPerChain: benchBestPerChain,
            regionDimensions: b.dimensions?.region,
            defaultView: defaultViewLabel(b),
            pinnedChain: pinnedChainOf(b),
            cellRanks: b.cellRanks,
          },
          result: r,
          rank,
          totalRanked: cohortRanked.length,
          tier,
          ...(unrankedCohort ? { unrankedCohort: true } : {}),
          ...(b.zeroIsAValue ? { zeroIsAValue: true } : {}),
          ...raceShareField(b, r.slug),
        };
        if (existing) {
          existing.appearances.push(appearance);
          if (!existing.categories.includes(b.category)) existing.categories.push(b.category);
          existing.wins += winsEarned;
          if (!existing.type && r.type) existing.type = r.type;
          if (existing.name === titleCaseSlug(key)) {
            const better = profileDisplayName(key, r);
            if (better !== existing.name) existing.name = better;
          }
        } else {
          byKey.set(key, {
            slug: canon.slug,
            name: profileDisplayName(canon.slug, r),
            type: r.type,
            appearances: [appearance],
            wins: winsEarned,
            categories: [b.category],
          });
        }
      }
    }
  }

  // Seed stub profiles for cohort venues that don't yet have a bench
  // appearance. Without this, /products/<slug> renders 404 for every
  // venue the harness tracks but no bench specifically ranks (e.g. the
  // perp cohort venues drift, edgex, extended, aevo, pacifica,
  // variational, ostium, grvt have no row in perp-fees or perp-funding,
  // so getProvider() returned undefined). The stub carries name + type
  // only; appearances stays empty so the product page still renders the
  // PerpVenueSection from the cohort harness without falsely claiming
  // bench coverage. PM cohort venues stay unaffected because every PM
  // venue already appears in at least one PM bench.
  for (const v of PERP_VENUE_SEED) {
    const key = v.slug.toLowerCase();
    if (byKey.has(key)) continue;
    byKey.set(key, {
      slug: v.slug,
      name: v.name,
      type: "protocol",
      appearances: [],
      wins: 0,
      categories: [],
    });
  }

  // Seed stub profiles for meta-providers registered in PROVIDER_REGISTRY
  // whose slug is intentionally NOT emitted as a bench row (they wrap
  // benches at the protocol / infra level instead). Without this,
  // /products/<slug> 404s even though the registry has a full org page.
  //   - gelato: hosts Ink's rpc-gel endpoint (bench row uses ink-official)
  //   - thirdweb: hosts <chainid>.rpc.thirdweb.com paths (currently not
  //     wired to any bench row after the 2026-07-24 removal that unblocked
  //     the /products/thirdweb 500 rollback loop)
  //   - wormhole: is the entire wormhole-vaa-latency bench itself; the
  //     rows are source_chain slugs (solana / ethereum / …), not "wormhole"
  for (const v of REGISTRY_STUB_SEED) {
    const key = v.slug.toLowerCase();
    if (byKey.has(key)) continue;
    byKey.set(key, {
      slug: v.slug,
      name: v.name,
      type: "protocol",
      appearances: [],
      wins: 0,
      categories: [],
    });
  }

  const profiles = Array.from(byKey.values()).filter(
    (p) => !isBlacklistedSlug(p.slug),
  );
  profiles.sort((a, b) => {
    if (a.wins !== b.wins) return b.wins - a.wins;
    if (distinctBenchCount(a.appearances) !== distinctBenchCount(b.appearances)) {
      return distinctBenchCount(b.appearances) - distinctBenchCount(a.appearances);
    }
    return a.name.localeCompare(b.name);
  });
  return profiles;
}

// Zombie slugs from the pre-collapse pm-api-latency split. The bench
// now ranks the parent provider only (codex), but stale materialize-worker
// snapshots can recreate ghost /products/<slug> pages with no data.
// Hard-block so getProvider() returns undefined and the route 404s cleanly.
//
// Exported as the single source of truth. related-providers.ts imports
// this set instead of duplicating the literal — PR #728 originally
// shipped two copies and they immediately drifted (composite URLs kept
// leaking into sitemap.xml + /products listing even after the page
// itself 404'd, see SEO audit 2026-06-24).
export const DEAD_COMPOSITE_SLUGS = new Set([
  "codex-kalshi",
  "codex-polymarket",
  "predexon-kalshi",
  "predexon-limitless",
  "predexon-polymarket",
]);

// Anonymous Hyperliquid builder addresses with no human-readable brand.
// The hyperliquid-frontends bench tracks 104 builders, ~15 of which have
// never been claimed by a frontend operator — they surface as raw
// `0x40e9d9fe...` slugs. Each one mints a thin /products/<hex> page
// titled "0x... review and live performance benchmarks", with no editorial
// body and no inbound brand search demand. Google indexed the lot as
// thin content and they were burning PageRank from the products hub.
//
// Filter at the profile and resolution layers so:
//   - `getProviders()` drops them before /products/index renders the table
//   - `getProviderSlugs()` drops them before sitemap.ts emits URLs
//   - `getProvider()` returns undefined so the per-slug page 404s and
//     Google deindexes via 404 signal
// The HL bench page itself still lists every builder in its leaderboard
// (that's the bench's job); only the dedicated /products/<hex> route is
// suppressed.

/** True when the slug looks like a raw hex builder address (e.g. an
 *  unidentified Hyperliquid frontend that hasn't been added to
 *  builders.json yet). The /products/<hex> route is blacklisted so
 *  these would 404 if linked. Used by ledger-table.tsx to render the
 *  row name as plain text instead of an anchor. */

export function isBlacklistedSlug(slug: string): boolean {
  const lc = slug.toLowerCase();
  return DEAD_COMPOSITE_SLUGS.has(lc) || isHexAddressSlug(lc);
}

// Cohort venues that should have a /products/<slug> page even when no
// bench in benchmarks/ ranks them. Imported as a flat list here to
// avoid a build-time cycle with the perp-stats module.
const PERP_VENUE_SEED = [
  { slug: "drift", name: "Drift" },
  { slug: "nado", name: "Nado" },
  { slug: "edgex", name: "edgeX" },
  { slug: "extended", name: "Extended" },
  { slug: "aevo", name: "Aevo" },
  { slug: "pacifica", name: "Pacifica" },
  { slug: "variational", name: "Variational" },
  { slug: "ostium", name: "Ostium" },
  { slug: "grvt", name: "GRVT" },
  { slug: "kalshi", name: "Kalshi" },
  { slug: "vest", name: "Vest" },
  { slug: "standx", name: "StandX" },
  { slug: "apex", name: "ApeX Omni" },
  { slug: "lighter-rh", name: "Lighter RH" },
  // The Coinbase perp row (cohort key "coinbase") is Coinbase
  // International. The funding benches key it coinbase-international, so
  // the page normally has appearances and the seed is skipped; it stays
  // as the safety net so the page exists when those benches are draft or
  // filtered out of a deploy.
  { slug: "coinbase-international", name: "Coinbase International" },
];

// Meta-providers that live in PROVIDER_REGISTRY but never appear as a
// bench row slug directly. Adding them here creates a stub profile so
// /products/<slug> renders the Organization page from the registry
// instead of 404-ing.
const REGISTRY_STUB_SEED = [
  { slug: "gelato", name: "Gelato" },
  { slug: "thirdweb", name: "ThirdWeb" },
  { slug: "wormhole", name: "Wormhole" },
];

/** Cross-request cache. The expensive part isn't `getBenchmarks()`
 *  itself (already wrapped in unstable_cache) but the per-provider
 *  ranking + wins + per-chain aggregation post-processing on top. A 60
 *  s revalidate aligns with the bench level ISR window and the standard
 *  `benchmarks` tag so any `revalidateTag('benchmarks')` clears this
 *  along with the rest of the data layer.
 *
 *  Key bump rationale (v1 to v2): adding PERP_VENUE_SEED changed the
 *  shape of the cached profile list (new entries for drift, vertex,
 *  edgex, extended, aevo, pacifica, variational, ostium, grvt). Without
 *  bumping the cache key, Vercel ISR keeps serving the pre-seed profile
 *  list until the `benchmarks` tag invalidates, which is what caused
 *  /products/<perp-venue> to keep 404-ing after PR #683 shipped. Always
 *  bump this key when the buildProviders() output shape changes. */
const buildProvidersCached = unstable_cache(
  buildProviders,
  // v4 bump: hex builder addresses + composite zombies are now filtered
  // at buildProviders() exit. Without this bump, Vercel ISR would keep
  // serving the v3 list (containing 0x... slugs) until the `benchmarks`
  // tag fires, leaving thin /products/<hex> URLs in the sitemap for the
  // next 60s window after deploy.
  // v5: bumped to flush the stale snapshot that didn't include the 6
  // newly identified HL frontends (invo, bitget-wallet, defi-saver,
  // unitywallet, marsgo, metamask-alt). Without the bump, /products/<slug>
  // 404s for them even after the YAML + builders.json updates landed.
  // v6: profile names now inherit bench spec casing (dRPC, USDC, dYdX)
  // instead of title-cased slugs. Bump flushes stale "Drpc"/"Usdc"
  // names from every title/H1/breadcrumb surface.
  // v8 (2026-09-22): seven perp venues joined PERP_VENUE_SEED (kalshi,
  // vest, standx, apex, lighter-rh and the cohort rows) and vertex became
  // nado. /products/vest, /products/standx and /products/lighter-rh were
  // 404 on staging while the v7 list outlived the deploy.
  // v9 (2026-09-23): coinbase-international joined PERP_VENUE_SEED.
  // v10 (2026-09-23): bench 278 rwa-solana-depth added paxg and buidl, and
  // appearances gained window and valueKind; /products/paxg was 404 and
  // every RWA rank read "(24h avg)" while the v9 list outlived the deploy.
  // v11 (2026-09-25): 273, 274 and 275 join prod; ~80 protocol tokens and
  // 41 L2s become product appearances the v10 list does not carry.
  // v12 (2026-09-25): bench 274 market cap floor; 11 micro cap tokens stop
  // being product appearances.
  // v13 (2026-09-27): lockstep with bench-unfiltered-v86 (bench 201 source
  // swap). Every trading-app formula is rewritten and the pump.fun and
  // BasedBot appearances lose their figures, so the v12 list would keep
  // showing retired dataset names on /products pages.
  // v14 (2026-09-27): lockstep with bench-unfiltered-v87. Four benches leave
  // production, so ~9 trading apps lose those appearances, and BasedBot leaves
  // bench 201 entirely; the v13 list would keep showing appearances and
  // formulas for benches production no longer serves.
  // v15 (2026-09-30): lockstep with bench-unfiltered-v88. GetBlock gains nine
  // appearances (the keyed cohort on the chain RPC benches) and its first
  // registry entry, so the v14 list would keep /products/getblock without them.
  // v17: lockstep with bench-unfiltered-v95. Pump Bridge and FOMO · Mobula
  // join bench 268, so the v16 list carries neither appearance, and
  // fomo-mobula gains its first registry entry.
  // v18: lockstep with bench-unfiltered-v97. BlockMachine gains fourteen
  // appearances across the seven keyed RPC benches, so the v17 list carries
  // none of them on /products/blockmachine.
  // v19: lockstep with bench-unfiltered-v98. Robinhood Chain gains its
  // l1-finality appearance.
  // v20: 0x leaves benches 304 and 033, so it is measured nowhere. Two
  // things move, not one: /products/0x stops existing (it is in
  // REMOVED_PRODUCT_SLUGS now), and every aggregator that shares those two
  // boards is ranked against a cohort one smaller, which is printed on its
  // own product page and in its compare and answers copy.
  // v21: Enso leaves bench 033 and so is measured nowhere, same as 0x at
  // v20. /products/enso retires and the nine aggregators left on that
  // board are ranked against a cohort one smaller again.
  // v22: maya, dash and zec gain a registry entry and a logo. Three rows
  // on the two new privacy boards were rendering as initials, and a
  // provider with a mark but no registry entry still gets a product page
  // with no official link and no description, which is the gap nordstern
  // sat in until #3273.
  // v23: six coin marks and six registry entries for bench 308, whose rows
  // were all rendering as initials.
  // v24: thorchain gains a mark and a registry entry; it was the last row on
  // the privacy boards still rendering as initials.
  // v27: bench 309 adds thirteen embedded wallet vendors, eleven of them
  // new to the site, each with a mark and a registry entry.
  // v28: appearances carry `defaultView`, so the badges of benches ranked
  // per profile or volume name the slice; a cached index lacks the field.
  // v29: the registry spells the brand Quicknode; a cached index would keep
  // the old QuickNode name for its whole TTL.
  // v30: bench 310 adds server wallet appearances (Lit, Portal and Dfns
  // new to the site) and bench 309 adds Portal.
  // v31: lockstep with bench-unfiltered-v118. Bench 311 adds six providers to
  //      the RPCs category's appearance set.
  // v32: Helius enters the keyed Solana cohort, warm and cold. A provider
  //      ENTERING is exactly what this key exists for: the index drives
  //      /products/helius, the compare pages and the answers, and a cached
  //      one would keep a Helius with no Solana appearance for its whole
  //      900 s TTL. Lockstep with bench-unfiltered-v122.
  // v33: wallet pricing audit 2026-10-30 (Dynamic and Circle re-priced,
  // the price reading on appearance rows).
  // v34: bench 312 adds paymaster appearances; Pimlico, Etherspot and
  //      Candide are new to the site. Lockstep with bench-unfiltered-v129.
  // v35: the per-chain leader stash no longer crowns a row the board
  //      publishes outside its ranking, and elects nobody on a tie. This
  //      index embeds the "#1 of N on <chain>" chip, so a cached one keeps
  //      claiming a rank the bench itself declines to give. Lockstep with
  //      bench-unfiltered-v130.
  // v37: Sushi's description described only its Hyperliquid perps frontend,
  //      which is not the product the two quote benches now rank it on. The
  //      description rides in this index, and a text change that never
  //      appeared despite a green deploy is on the record here, so the key
  //      moves rather than trusting the 900 s TTL to carry it.
  // v38: Trnch is new to the site, not just new to a bench, so it needs a
  //      product page and two bench appearances that this index carries.
  //      Lockstep with bench-unfiltered-v139.
  // v40: Trnch withdrawn. It was new to the site, so it LOSES a product
  //      page as well as two bench appearances, and this index carries
  //      both. Lockstep with bench-unfiltered-v142.
  // v41: BlockVectra is new to the site: a product page and three bench
  //      appearances. Lockstep with bench-unfiltered-v143.
  // v42: tuleep.trade is Proliquid: the product page's name, description
  //      and links ride in this index. Lockstep with bench-unfiltered-v144.
  // v44: bench 313 adds two rows that are timings rather than vendors, so
  //      no company gains a product page, but the index still carries the
  //      appearances. Lockstep with bench-unfiltered-v147.
  // v45: appearances on the nine race benches carry the provider's share
  //      of wins (raceShare); a cached index without it shows the ~0 ms
  //      lag behind the first arrival on product pages.
  // v46: registry entries for Algorand, Aptos, Near, Somnia, ICP, Sei,
  //      Cronos and Kaia (discussion #2270), whose product pages had no
  //      link or description; the description rides in this index.
  // v47: bench 031 network-fees gains eight chain rows, each a new bench
  //      appearance. Lockstep with bench-unfiltered-v149.
  // v48: bench 034 token-deployment-cost gains twelve chain rows, each a new
  //      bench appearance this index carries. Lockstep with
  //      bench-unfiltered-v150.
  // v49: l1-finality adds six chain rows (sei, cronos, kaia, near, icp,
  //      algorand). Chains, not vendors, but the index carries the
  //      appearances. Lockstep with bench-unfiltered-v151.
  // v50: bench 026 gains eight chain rows (Aptos, NEAR, Kaia, Algorand,
  //      ICP, Gram, Sei, Cronos); the index carries their appearances.
  //      Lockstep with bench-unfiltered-v152.
  // v51: bench 313 rebuilt around aggregators. Four vendors gain an
  //      appearance and four `-same-block` aliases land in both tables.
  //      Lockstep with bench-unfiltered-v153.
  // v52: BlockVectra joins the Katana RPC page (issue #3462), a new
  //      appearance. Lockstep with bench-unfiltered-v157.
  // v53: Trnch returns, and it is new to the SITE again rather than to
  //      one bench: it regains a product page as well as two bench
  //      appearances, and this index carries both.
  //      Lockstep with bench-unfiltered-v159.
  // v54: FluxRPC is new to the site: a product page and a keyed Solana
  //      appearance, warm and cold. Lockstep with bench-unfiltered-v166.
  // v55: bench 314 solana-rpc-ws gives four providers a Solana WebSocket
  //      appearance. Lockstep with bench-unfiltered-v168.
  // v56: bench 313 drops SushiSwap, so Sushi loses two appearances and
  //      this index carries them. Lockstep with bench-unfiltered-v170.
  // v57: bench 313 declares LI.FI unranked on both tiers, so it leaves the
  //      leader pool (citationCandidates filters unrankedLabel). LI.FI loses
  //      its rank chip for this bench and ParaSwap's card goes from #1 of 4
  //      to #1 of 3, which is the point: LI.FI's row divides by 20 tokens
  //      where the others divide by 27, so ranking it ranked who we managed
  //      to ask. Lockstep with bench-unfiltered-v180.
  // v58: an unranked row with no reading stays unresponsive instead of
  //      being promoted to live with zeros, so its product-page appearance
  //      changes shape. Lockstep with bench-unfiltered-v181.
  // v59: LI.FI re-enters bench 313's leader pool (its unranked label is
  //      gone), and Trnch gets its brand mark where it had initials.
  //      Lockstep with bench-unfiltered-v183.
  // v60: Trnch returns to benches 033 and 304, so it gains two appearances
  //      that this index carries. Its product page never left this time: it
  //      came back with bench 313 in #3511. Lockstep with
  //      bench-unfiltered-v184.
  // v61: thirteen chain RPC pages retire, so every provider on them loses
  //      that appearance. Lockstep with bench-unfiltered-v187.
  // v62: BlockVectra gains two appearances, ethereum-rpc and arbitrum-rpc.
  //      Lockstep with bench-unfiltered-v189.
  // v63: Afterbell gains its first appearance, bench 030.
  // v64: Bubblemaps is new to the SITE and not only to a bench, so it
  //      needs a product page and the bench appearances this index carries.
  //      Lockstep with bench-unfiltered-v191.
  // v65: Thyme Gate is new to the SITE, so it needs a product page as well
  //      as the four bench appearances this index carries. Lockstep with
  //      bench-unfiltered-v193.
  // v66: BlockVectra gains its Optimism appearance (#3585).
  //      Lockstep with bench-unfiltered-v195.
  // v67: BlockVectra gains two appearances, boba-rpc and
  //      world-chain-rpc. Lockstep with bench-unfiltered-v197.
  // v68: MOJO is new to the SITE, not only to a bench: it gains a
  //      product page as well as the bench 030 appearance this index
  //      carries. Lockstep with bench-unfiltered-v198.
  // v69: WebSocket race appearances carry the first-to-push share as
  //      their value, and Alchemy gains seven of them. Lockstep with
  //      bench-unfiltered-v199.
  // v70: True Markets is new to the SITE, not only to a bench: it gains
  //      a product page as well as the bench 030 appearance this index
  //      carries. Lockstep with bench-unfiltered-v200.
  // v71: Metastreams is new to the SITE: a product page plus its bench
  //      001 and 004 appearances. Lockstep with bench-unfiltered-v201.
  // v72: Codex gains its bench 008 appearance. Already on the site, so
  //      no new product page. Lockstep with bench-unfiltered-v202.
  // v73: RpcNode is new to the SITE: a product page plus eleven RPC
  //      appearances. Lockstep with bench-unfiltered-v203.
  // v74: RpcNode loses four appearances (Polygon, Arbitrum, Optimism,
  //      Base). Lockstep with bench-unfiltered-v204.
  // v75: RpcNode gains four appearances (Bitcoin, BCH, Dogecoin, Aptos).
  //      Lockstep with bench-unfiltered-v206.
  // v76: bench 004 per-chain appearances on Base and Robinhood.
  //      Lockstep with bench-unfiltered-v207.
  // v77: FiatBear is new to the site (bench 030 builder).
  //      Lockstep with bench-unfiltered-v208.
  // v78: Binance, Bybit, OKX, Bitget, MEXC, Gate and KuCoin gain a
  //      bench 007 appearance. Lockstep with bench-unfiltered-v210.
  // v79: appearances carry the bench's pinned chain, so a provider with
  //      no figure there reads "not measured on Base" (off-pin-coverage).
  // v80: Metastreams gains bench 305 and 008 appearances.
  //      Lockstep with bench-unfiltered-v211.
  // v81: PerpSlap is new to the site (bench 030 builder).
  //      Lockstep with bench-unfiltered-v213.
  // v82: Prow is new to the site (bench 030 builder).
  //      Lockstep with bench-unfiltered-v214.
  // v83: bench 001 changes unit (s to pct) and drops GeckoTerminal.
  //      Lockstep with bench-unfiltered-v216.
  // v84: refresh the PerpSlap builder fee in the provider description.
  // v85: Variational gains a bench 007 appearance.
  //      Lockstep with bench-unfiltered-v217.
  // v86: Willow is new to the SITE: a product page plus seven RPC
  //      appearances. Lockstep with bench-unfiltered-v218.
  // v87: the six bench 001 feeds gain appearances on benches 315 and 316.
  //      Lockstep with bench-unfiltered-v219.
  // v88: Sim by Dune loses its bench 090 appearance. Lockstep with
  //      bench-unfiltered-v220.
  // v89: EntropyIO is new to the SITE: a product page plus a bench 030
  //      appearance. Lockstep with bench-unfiltered-v221.
  // v91: perp venues gain a bench 276 appearance on production.
  //      Lockstep with bench-unfiltered-v223.
  // v92: Holosol joins the keyed RPC cohort on eight chains (warm, cold and
  //      heavy where the chain has a heavy arm). New rows and a new product.
  // v93: bench 317 adds Gains x1000 and renames Gains x500 to Gains degen.
  // v94: bench 317 folds Gains x1000 into Gains degen.
  // v95: Carbium is new to the SITE: a product page plus a Solana RPC appearance.
  //      Lockstep with bench-unfiltered-v227.
  // v96: Carbium gains a bench 102 appearance.
  // v97: bench 318 adds six issuer appearances (usdc, usdt, pyusd, usdg,
  //      usdp, kraken-por). Lockstep with bench-unfiltered-v229.
  // v98: bench 317 drops Nova x500 and Nova BTC x1000. Lockstep with
  //      bench-unfiltered-v230.
  // v99: Willow gains its keyed rows on four RPC pages. Lockstep with
  //      bench-unfiltered-v231.
  // v100: benches 268, 279 and 313 leave production. Lockstep with
  //       bench-unfiltered-v232.
  // v102: BlockVectra joins six public RPC cohorts (#3872). Lockstep with
  //       bench-unfiltered-v233.
  // v103: LCX Liberty DEX appears on benches 033 and 304. Lockstep with
  //       bench-unfiltered-v234.
  // v104: ZecBlock joins the Zcash RPC bench (#3912). Lockstep with
  //       bench-unfiltered-v235.
  // v105: Nano is new to the SITE, one bench 006 appearance. Lockstep with
  //       bench-unfiltered-v236.
  // v106: BlockVectra joins rpc-cost and rpc-free-tier (#3871). Lockstep with
  //       bench-unfiltered-v237.
  // v107: privacy reset. Maya leaves the site with benches 306 and 307.
  //       Lockstep with bench-unfiltered-v238.
  // v108: benches 320 and 321 bring eleven providers new to the site
  //       (eigenwallet, BasicSwap, RetoSwap, BitcoinVN, ChangeNOW, Exolix,
  //       Wagyu, Bitfinex, WhiteBIT, HitBTC, Gemini) and Maya back.
  //       Lockstep with bench-unfiltered-v239.
  // v109: the privacy split adds Godex, FixedFloat, HTX, Poloniex, MEXC,
  //       Gate, Coinbase, OKX, KuCoin and four wrapped tokens to the privacy
  //       benches. Lockstep with bench-unfiltered-v240.
  // v112: lockstep with bench-unfiltered-v245 (privacy benches released).
  // v111: lockstep with bench-unfiltered-v243 (benches 333 and 334).
  // v110: lockstep with bench-unfiltered-v241 (privacy benches 329 to 332).
  // v113: lockstep with bench-unfiltered-v246 (BlockVectra joins BNB Chain).
  // v114: lockstep with bench-unfiltered-v247 (bench 030 adds Feel.cash).
  // v115: lockstep with bench-unfiltered-v248 (BlockVectra joins Gnosis, ZKsync, Linea, Mantle, Monad).
  // v116: lockstep with bench-unfiltered-v249 (BlockReq is new to the site, six RPC pages).
  // v117: lockstep with bench-unfiltered-v250 (bench 083 ranks zero incidents).
  // v118: lockstep with bench-unfiltered-v251 (Maya leaves 330 and 334).
  // v119: lockstep with bench-unfiltered-v256 (BlockVectra joins the Sonic and Berachain public RPC cohorts).
  // v120: lockstep with bench-unfiltered-v257 (Variational gains a bench 007 appearance on production).
  // v121: lockstep with bench-unfiltered-v258 (four Nano node operators).
  // v122: eleven RPC benches retire and sixteen lose a dead provider, so
  //       those appearances go. Lockstep with bench-unfiltered-v259.
  // v123: lockstep with bench-unfiltered-v260 (kiloex, socket, four chains
  //       and bench 284 leave).
  // v124: lockstep with bench-unfiltered-v261 (bench 030 adds HyperPodium).
  // v125: lockstep with bench-unfiltered-v264 (Lava leaves rpc-capabilities and rpc-reliability).
  // v126: lockstep with bench-unfiltered-v266 (Nano gains a bench 031
  //       appearance).
  // v127: lockstep with bench-unfiltered-v267 (Ours joins perp-fees and perp-active-markets).
  // v128: lockstep with bench-unfiltered-v268 (bench 067 adds BTB Finance).
  ["providers-v128"],
  // 900 s: the provider index feeds products / compare / answers, whose
  // numbers move slowly, and this revalidate is also the effective ISR
  // period of those ~500 pages (Next takes the min across a route's caches).
  { revalidate: 900, tags: ["benchmarks"] },
);

/**
 * Process-local memo in front of the cache layers.
 *
 * The unstable_cache above silently fails to store its result on Vercel
 * ("items over 2MB can not be cached": the profile list is ~2.2 MB), so
 * every render was rebuilding the whole index (rank 224 benches, per
 * chain) from scratch. Fluid compute keeps a function instance alive
 * across many requests, so a 60 s in-memory memo removes nearly all of
 * that CPU even when the data cache cannot hold the value. The blob
 * published by the worker (providers.json) is preferred when present: then
 * the instance does no ranking at all, only a parse.
 */
const PROVIDERS_MEMO_TTL_MS = 300_000;
let providersMemo: { at: number; value: Promise<ProviderProfile[]> } | null = null;

async function loadProvidersMemoized(): Promise<ProviderProfile[]> {
  const now = Date.now();
  if (providersMemo && now - providersMemo.at < PROVIDERS_MEMO_TTL_MS) {
    return providersMemo.value;
  }
  const value = (async () => {
    const fromBlob = await loadProvidersFromBlob().catch(() => null);
    const profiles =
      fromBlob && fromBlob.length > 0 ? fromBlob : await buildProvidersCached();
    return confineToThisDeploy(await withStagingBenches(profiles));
  })();
  providersMemo = { at: now, value };
  value.catch(() => {
    providersMemo = null;
  });
  return value;
}

/**
 * Staging only: a dev-only bench merged to dev but not yet on main has no
 * appearance in the worker's providers blob, so its new providers have no
 * product page and its known providers do not list it. Build the missing
 * appearances from those benches (their own view, live on staging when no
 * blob exists, see liveOnStaging in spec.ts) and merge them in. A profile
 * the blob already has keeps everything it had and only gains the missing
 * benches. Production never runs this.
 */
async function withStagingBenches(profiles: ProviderProfile[]): Promise<ProviderProfile[]> {
  if (IS_PRODUCTION) return profiles;
  const covered = new Set(profiles.flatMap((p) => p.appearances.map((a) => a.benchmark.slug)));
  const specs = await loadSpecsUncached().catch(() => []);
  const missing = specs.map((s) => s.slug).filter((slug) => DEV_ONLY_BENCH_SLUGS.has(slug) && !covered.has(slug));
  if (missing.length === 0) return profiles;
  const benches = (await Promise.all(missing.map((slug) => getBenchmark(slug).catch(() => undefined)))).filter(
    (b): b is Benchmark => b != null && b.status !== "draft",
  );
  if (benches.length === 0) return profiles;
  const extra = buildProvidersFromBenches(benches);
  const bySlug = new Map(profiles.map((p) => [p.slug, p]));
  const out = [...profiles];
  for (const e of extra) {
    const have = bySlug.get(e.slug);
    if (!have) {
      out.push(e);
      continue;
    }
    const idx = out.indexOf(have);
    out[idx] = {
      ...have,
      appearances: [...have.appearances, ...e.appearances],
      wins: have.wins + e.wins,
      categories: [...new Set([...have.categories, ...e.categories])],
    };
  }
  return out;
}

/** The providers blob is built by the worker from the `dev` checkout, so
 *  on production it credits appearances on benches whose spec is not on
 *  `main` (dev-only benches: the page 404s there). Every product page
 *  then linked 3 to 7 dead bench and compare URLs (Search Console 2026-09:
 *  271 404s; audit 2026-09-19). Keep only appearances whose bench exists
 *  in this deployment's spec set (and is not removed; main also excludes
 *  its DEV_ONLY_BENCH_SLUGS), recount
 *  wins from what is left, and drop a profile that has nothing left. On
 *  dev every bench exists and this is a no-op. Falls open (no filtering)
 *  when the spec directory cannot be read. */
async function confineToThisDeploy(
  profiles: ProviderProfile[],
): Promise<ProviderProfile[]> {
  const specs = await loadSpecsUncached().catch(() => []);
  if (specs.length === 0) return profiles;
  const here = new Set(specs.map((s) => s.slug));
  const keep = (slug: string) =>
    here.has(slug) && !REMOVED_BENCH_SLUGS.has(slug);
  const out: ProviderProfile[] = [];
  for (const p of profiles) {
    if (p.appearances.every((a) => keep(a.benchmark.slug))) {
      out.push(p);
      continue;
    }
    const appearances = p.appearances.filter((a) => keep(a.benchmark.slug));
    if (appearances.length === 0) continue;
    const dropped = p.appearances.filter((a) => !keep(a.benchmark.slug));
    // Wins: 1 per aggregate #1 without chain dimensions, 1 per chain led
    // with them (the rule in buildProvidersFromBenches). Subtract what the
    // dropped appearances contributed rather than recomputing from scratch.
    let lostWins = 0;
    const chainWins = { ...(p.chainWins ?? {}) };
    for (const a of dropped) {
      const hasChainDims =
        (a.benchmark.chainDimensions ?? []).some((c) => c.value !== "all");
      if (hasChainDims) {
        const led = Object.entries(a.rankPerChain ?? {}).filter(([, v]) => v.rank === 1);
        lostWins += led.length;
        for (const [chain] of led) {
          if (chainWins[chain]) chainWins[chain] -= 1;
          if (!chainWins[chain]) delete chainWins[chain];
        }
      } else if (a.rank === 1) {
        lostWins += 1;
      }
    }
    const categories = [...new Set(appearances.map((a) => a.benchmark.category))];
    out.push({
      ...p,
      appearances,
      wins: Math.max(0, p.wins - lostWins),
      categories,
      chainWins: Object.keys(chainWins).length > 0 ? chainWins : undefined,
    });
  }
  return out;
}

export const getProviders = cache(loadProvidersMemoized);

export async function getProviderSlugs(): Promise<string[]> {
  const profiles = await getProviders();
  return profiles.map((p) => p.slug);
}

export async function getProvider(slug: string): Promise<ProviderProfile | undefined> {
  // Early reject blacklisted slugs (dead composites + anonymous hex
  // builder addresses) so /products/<slug> 404s cleanly even if a stale
  // cache layer ever produces a profile. Mirrors the buildProviders()
  // filter; cheap second guard against eventual-consistency leaks.
  if (isBlacklistedSlug(slug)) return undefined;
  const profiles = await getProviders();
  // Aliased URLs (e.g. /products/helius-sender, /products/btc-usd) resolve
  // to the canonical profile so backward-compat links keep working.
  const canon = canonicalize(slug).slug;
  return profiles.find((p) => p.slug.toLowerCase() === canon);
}

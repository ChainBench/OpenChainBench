import { SITE_HOST } from "@/lib/site";

/**
 * Referrer and path classification. Pure functions, unit tested.
 *
 * The AI assistant channel is the number this dashboard exists for: a visit
 * referred by ChatGPT, Perplexity, Claude or Gemini is a citation that
 * converted, the only direct measurement of the GEO work. The lists are
 * exported so the weekly HogQL series can embed the same domains and the two
 * surfaces cannot disagree.
 */

export type Channel = "ai" | "search" | "social" | "direct" | "referral" | "internal";

export const AI_DOMAINS = [
  "chatgpt.com",
  "chat.openai.com",
  "openai.com",
  "perplexity.ai",
  "www.perplexity.ai",
  "claude.ai",
  "gemini.google.com",
  "bard.google.com",
  "copilot.microsoft.com",
  "you.com",
  "phind.com",
  "poe.com",
  "kagi.com",
  "grok.com",
  "x.ai",
  "mistral.ai",
  "chat.mistral.ai",
  "meta.ai",
] as const;

export const SEARCH_DOMAINS = [
  "google.com",
  "www.google.com",
  "bing.com",
  "www.bing.com",
  "duckduckgo.com",
  "search.yahoo.com",
  "yandex.ru",
  "yandex.com",
  "baidu.com",
  "www.baidu.com",
  "ecosia.org",
  "www.ecosia.org",
  "search.brave.com",
  "startpage.com",
  "qwant.com",
  "www.qwant.com",
  "naver.com",
  "search.naver.com",
] as const;

export const SOCIAL_DOMAINS = [
  "x.com",
  "twitter.com",
  "t.co",
  "linkedin.com",
  "www.linkedin.com",
  "lnkd.in",
  "reddit.com",
  "www.reddit.com",
  "old.reddit.com",
  "out.reddit.com",
  "news.ycombinator.com",
  "t.me",
  "telegram.org",
  "web.telegram.org",
  "warpcast.com",
  "farcaster.xyz",
  "facebook.com",
  "www.facebook.com",
  "l.facebook.com",
  "youtube.com",
  "www.youtube.com",
  "discord.com",
  "medium.com",
  "substack.com",
  "mirror.xyz",
  "paragraph.xyz",
] as const;

const siteHost = SITE_HOST.toLowerCase();

export function classifyReferrer(domain: string | null | undefined): Channel {
  const d = (domain ?? "").toLowerCase().trim();
  if (!d || d === "$direct" || d === "direct" || d === "(none)") return "direct";
  if (d === siteHost || d.endsWith(`.${siteHost}`)) return "internal";
  const matches = (list: readonly string[]) => list.some((x) => d === x || d.endsWith(`.${x}`));
  if (matches(AI_DOMAINS)) return "ai";
  // Google: the search engine on any country TLD is search; every other
  // property (docs, mail, translate, sites) is a referral.
  if (/^(www\.)?google\.[a-z.]+$/.test(d)) return "search";
  if (/(^|\.)google\.[a-z.]+$/.test(d)) return "referral";
  if (/^(www\.)?bing\.com$/.test(d) || d.endsWith(".bing.com")) return "search";
  if (matches(SEARCH_DOMAINS)) return "search";
  if (matches(SOCIAL_DOMAINS)) return "social";
  return "referral";
}

const REFERRING_DOMAIN = "lower(properties.$referring_domain)";
const UTM_SOURCE = "lower(properties.utm_source)";

export function domainPattern(list: readonly string[]): string {
  const domains = list.map((x) =>
    x.replace(/[^a-z0-9.-]/g, "").replaceAll(".", "[.]"),
  );
  return `(^|[.])(${domains.join("|")})$`;
}

function listPredicate(column: string, list: readonly string[]): string {
  return `match(${column}, '${domainPattern(list)}')`;
}

const NO_REFERRER = `coalesce(${REFERRING_DOMAIN}, '') IN ('', '$direct')`;
const AI_UTM_SOURCE = listPredicate(UTM_SOURCE, AI_DOMAINS);

export const SOURCE_DOMAIN = `multiIf(
  ${NO_REFERRER} AND ${AI_UTM_SOURCE}, ${UTM_SOURCE},
  ${NO_REFERRER}, '$direct',
  ${REFERRING_DOMAIN})`;

/** HogQL predicate on SOURCE_DOMAIN mirroring classifyReferrer's
 *  rules for one channel: exact or subdomain match on the list, plus, for
 *  search, Google's and Bing's country hosts. Kept next to the TS rule so
 *  the KPI (SQL) and the channel table (TS) count the same visitors. */
export function referrerPredicate(
  channel: "ai" | "search",
  column = SOURCE_DOMAIN,
): string {
  const list = channel === "ai" ? AI_DOMAINS : SEARCH_DOMAINS;
  const extra =
    channel === "search"
      // Character classes instead of backslash escapes: HogQL strings reject `\.`.
      ? ` OR match(${column}, '^(www[.])?google[.][a-z.]+$') OR match(${column}, '^([a-z]+[.])?bing[.]com$')`
      : "";
  // gemini.google.com is AI, never search: excluded here, listed in AI_DOMAINS.
  const notAi = channel === "search" ? ` AND NOT (${column} IN ('gemini.google.com', 'bard.google.com'))` : "";
  return `((${listPredicate(column, list)}${extra})${notAi})`;
}

export type Section =
  | "home"
  | "benchmarks"
  | "rpc"
  | "compare"
  | "answers"
  | "products"
  | "chains"
  | "hubs"
  | "reports"
  | "docs"
  | "api"
  | "other";

export const SECTION_LABEL: Record<Section, string> = {
  home: "Home",
  benchmarks: "Bench pages",
  rpc: "RPC pages",
  compare: "Compare",
  answers: "Answers",
  products: "Products",
  chains: "Chains",
  hubs: "Hubs",
  reports: "Reports",
  docs: "Docs and about",
  api: "API and feeds",
  other: "Other",
};

const HUBS = new Set([
  "/rpc",
  "/bridge",
  "/perps",
  "/perp",
  "/hyperliquid",
  "/prediction-markets",
  "/wallets",
  "/aggregators",
  "/staking",
  "/stablecoins",
  "/l2",
  "/memecoins",
]);

export function classifyPath(pathname: string | null | undefined): Section {
  const raw = (pathname ?? "/").split("?")[0].split("#")[0];
  const p = raw.length > 1 ? raw.replace(/\/+$/, "") : raw;
  if (p === "/" || p === "") return "home";
  if (p.startsWith("/benchmarks/")) {
    const slug = p.split("/")[2] ?? "";
    return slug.endsWith("-rpc") || slug.startsWith("keyed-rpc-") ? "rpc" : "benchmarks";
  }
  if (p === "/benchmarks") return "benchmarks";
  if (p.startsWith("/compare")) return "compare";
  if (p.startsWith("/answers")) return "answers";
  if (p.startsWith("/products") || p.startsWith("/alternatives")) return "products";
  if (p.startsWith("/chains")) return "chains";
  if (HUBS.has(p) || p.startsWith("/hyperliquid/") || p.startsWith("/perp/")) return "hubs";
  if (p.startsWith("/reports")) return "reports";
  if (p.startsWith("/api") || p === "/llms.txt" || p === "/llms-full.txt" || p.endsWith(".xml") || p.endsWith(".json")) return "api";
  if (["/methodology", "/about", "/contribute", "/mcp", "/team", "/press", "/partners", "/docs"].some((x) => p === x || p.startsWith(`${x}/`))) return "docs";
  return "other";
}

import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { MetadataRoute } from "next";
import { getAllReports, getAllReportCategories } from "@/lib/reports/loader";
import { COMPARE_PAIRS } from "@/data/compare-pairs";
import { REMOVED_BENCH_SLUGS } from "@/middleware";
import { isDevOnlyBench, isDevOnlyRoute } from "@/lib/removed-benches";
import { REMOVED_PRODUCT_SLUGS } from "@/lib/removed-benches";
import { getSpecs } from "@/lib/spec";
import { PROVIDER_REGISTRY } from "@/data/provider-registry";
import { PERP_PRODUCT_PILL_SLUGS } from "@/lib/perp-venue-context";
import { loadAllAlternatives } from "@/lib/alternatives";
import { loadAllAnswers } from "@/lib/answers";
import { CHAIN_BY_SLUG, CHAINS } from "@/lib/chains";
import { canonicalChainSlug } from "@/lib/chain-aliases";
import { CATEGORIES } from "@/lib/categories";
import { REQUEST_PAGE_PATH } from "@/lib/api-access/contract";
import { SITE } from "@/data/site";
import { loadSitemapBlob, type SitemapBench } from "@/lib/sitemap-blob";
import { adHocPairs } from "@/lib/compare/adhoc-pairs";
import { canonicalize, getProvider, getProviders, type ProviderProfile, isBlacklistedSlug } from "@/lib/providers";
import { isPairLinkable } from "@/lib/related-providers";
import { isExpiredPage, THIN_RPC_MIN_RESULTS } from "@/lib/provider-filters";
import type { Answer } from "@/lib/answers";
import { fetchPerpMarketsIndex } from "@/lib/perp-markets-explorer";
import type { ScreenRead } from "@/lib/perp-screen-read";
import { isIndexedMarket, type MarketsIndex } from "@/lib/perp-screens/markets";
import { perpMarketHref } from "@/lib/perp-screens/market-href";

// Was previously `force-static` + `revalidate: false`, which baked the
// sitemap at build time and never refreshed it (dropped freshly added
// benches from the sitemap until someone redeployed).
//
// Then we used `revalidate: 3600` — until the sitemap grew past 2.4 MB
// once the HL frontends bench shipped 104 builders × multiple route
// variants. Next's Data Cache hard-caps at 2 MB per item, every build
// failed with "Failed to build /sitemap.xml/route after 3 attempts".
//
// Now on `force-dynamic`: runs at request time, never goes through the
// 2 MB Data Cache, explicit Cache-Control held edge-side for an hour.
//
// Even on dynamic, Next still discovers the route at build time. If
// the data loaders inside throw (KV blackout, Prom timeout, snapshot
// schema mismatch) the build fails. The whole function is wrapped in
// a top-level try/catch so a transient outage falls back to a static
// surface (static routes + chains + answers) and the build still
// succeeds; the next ISR refresh recovers automatically.

// Stable per deploy, not per request. process.env.NEXT_PUBLIC_BUILD_TIME
// is injected in next.config.ts at build time. Falling back to new Date()
// keeps local dev working. Critical: must NOT be `new Date()` at request
// time because the sitemap runs on force-dynamic (see header comment) so
// every Google crawl would otherwise see a fresh lastmod on every URL
// and Google would discard the signal as unreliable sitewide.
const BUILD_TIME = process.env.NEXT_PUBLIC_BUILD_TIME
  ? new Date(process.env.NEXT_PUBLIC_BUILD_TIME)
  : new Date();
// Vercel's build container doesn't preserve git-checkout mtimes — every
// file gets reset to the build-system default (Oct 20 2018), which leaks
// into the sitemap as `<lastmod>2018-10-20T...</lastmod>` for editorial
// hub pages and tells Google these pages haven't moved in years. Anything
// pre-dating the codebase is garbage; fall back to BUILD_TIME so the
// crawler sees a current timestamp and keeps the pages in the warm pool.
const REAL_REPO_BIRTH = new Date("2024-01-01");

// Prebuilt manifest of `src/app/<rel>` → git-log %ct (Unix seconds) for
// editorial hub pages. Written by scripts/emit-page-mtimes.ts during
// prebuild so the sitemap can emit a real per-page <lastmod> derived
// from git history, instead of Vercel's build-container mtime (which
// resets every file to Oct 20 2018). Missing entries silently fall
// through to the statSync path below, then to BUILD_TIME. Read once
// at module scope so /sitemap.xml doesn't restat the file per page.
const MTIME_MANIFEST_PATH = path.join(
  process.cwd(),
  "data",
  "page-mtimes.json",
);
const MTIME_MANIFEST: Record<string, number> = (() => {
  try {
    return JSON.parse(readFileSync(MTIME_MANIFEST_PATH, "utf8"));
  } catch {
    return {};
  }
})();

function pageMtime(relPath: string): Date {
  const gitSeconds = MTIME_MANIFEST[relPath];
  if (typeof gitSeconds === "number" && Number.isFinite(gitSeconds)) {
    const gitDate = new Date(gitSeconds * 1000);
    if (gitDate > REAL_REPO_BIRTH) return gitDate;
  }
  try {
    const mtime = statSync(path.join(process.cwd(), "src/app", relPath)).mtime;
    if (mtime < REAL_REPO_BIRTH) return BUILD_TIME;
    return mtime;
  } catch {
    return BUILD_TIME;
  }
}

/**
 * Last editorial change of a content file, from the prebuild manifest
 * ("bench:<slug>", "answer:<slug>", "alt:<slug>", "compare-pairs"). The
 * data on a bench page moves every minute; the page's <lastmod> is the
 * last time its spec (copy, cohort, methodology) changed. Until this,
 * bench URLs carried lastRunAt and 870 of 879 sitemap entries shared one
 * day, which Google treats as no signal at all.
 */
function editorialMtime(key: string): Date | null {
  const secs = MTIME_MANIFEST[key];
  if (typeof secs !== "number" || !Number.isFinite(secs)) return null;
  const d = new Date(secs * 1000);
  return d > REAL_REPO_BIRTH ? d : null;
}

/** Newest editorial change among several manifest keys, else the fallback. */
function newestEditorial(keys: string[], fallback: Date): Date {
  let best: Date | null = null;
  for (const k of keys) {
    const d = editorialMtime(k);
    if (d && (!best || d > best)) best = d;
  }
  return best ?? fallback;
}

async function safeLoad<T>(
  label: string,
  loader: () => Promise<T>,
  fallback: T,
): Promise<T> {
  try {
    return await loader();
  } catch (err) {
    console.warn(
      `[sitemap] ${label} loader threw, falling back to empty:`,
      err,
    );
    return fallback;
  }
}

function reportsRoutes(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = [
    {
      url: `${SITE.url}/reports`,
      lastModified: pageMtime("reports/page.tsx"),
      changeFrequency: "monthly",
      priority: 0.8,
    },
  ];
  try {
    const reports = getAllReports();
    for (const cat of getAllReportCategories()) {
      // A category index changes when a report is published in it, not
      // on every deploy.
      const newest = reports
        .filter((r) => r.categorySlug === cat)
        .reduce<Date | null>((acc, r) => {
          const d = new Date(r.updatedAt ?? r.publishedAt);
          return !acc || d > acc ? d : acc;
        }, null);
      entries.push({
        url: `${SITE.url}/reports/${cat}`,
        lastModified: newest ?? pageMtime("reports/page.tsx"),
        changeFrequency: "monthly",
        priority: 0.7,
      });
    }
    for (const r of reports) {
      entries.push({
        url: `${SITE.url}/reports/${r.categorySlug}/${r.slug}`,
        lastModified: new Date(r.updatedAt ?? r.publishedAt),
        changeFrequency: "monthly",
        priority: 0.85,
      });
    }
  } catch (err) {
    // A silent catch here is not cheap: the reports loader throwing takes
    // every report URL out of the sitemap at once, and nothing says so.
    // Log it the way safeLoad does, so a missing content dir and a broken
    // loader stop looking identical.
    console.error("[sitemap] reports loader threw", err);
  }
  return entries;
}

const PERP_SCREENS = ["funding-arb", "oi-skew", "markets"];

function perpScreenRoutes(lastModified: Date): MetadataRoute.Sitemap {
  return PERP_SCREENS.map((screen) => ({
    url: `${SITE.url}/perps/${screen}`,
    lastModified,
    changeFrequency: "hourly" as const,
    priority: 0.8,
  }));
}

function perpHubRoutes(catalogTs: Date): MetadataRoute.Sitemap {
  return [
    { url: `${SITE.url}/perps`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    { url: `${SITE.url}/perps/leaderboard`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.85 },
    { url: `${SITE.url}/gains`, lastModified: catalogTs, changeFrequency: "daily", priority: 0.85 },
    ...perpScreenRoutes(catalogTs),
    { url: `${SITE.url}/perps/eth`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.8 },
    { url: `${SITE.url}/perps/btc`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.8 },
    { url: `${SITE.url}/perps/sol`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.8 },
  ];
}

function staticHubRoutes(catalogTs: Date): MetadataRoute.Sitemap {
  return [
    { url: SITE.url, lastModified: catalogTs, changeFrequency: "daily", priority: 1.0 },
    { url: `${SITE.url}/benchmarks`, lastModified: catalogTs, changeFrequency: "daily", priority: 0.9 },
    { url: `${SITE.url}/products`, lastModified: catalogTs, changeFrequency: "daily", priority: 0.9 },
    { url: `${SITE.url}/hyperliquid`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    { url: `${SITE.url}/prediction-markets`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    { url: `${SITE.url}/rpc`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    ...perpHubRoutes(catalogTs),
    { url: `${SITE.url}/rwa`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    { url: `${SITE.url}/bridge`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    { url: `${SITE.url}/trading-apps`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    // Every other hub above was listed here from the day it shipped; this
    // one was not, with no comment saying why, while the product pages
    // linked to it and production served it. An omission, not a decision.
    { url: `${SITE.url}/data-api`, lastModified: catalogTs, changeFrequency: "hourly", priority: 0.9 },
    // Legal. Low priority and rarely changed, but they must be crawlable:
    // the ChatGPT app directory requires a reachable Privacy Policy URL and
    // Terms of Service URL for the MCP listing, and a reviewer follows them.
    { url: `${SITE.url}/privacy`, lastModified: catalogTs, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE.url}/terms`, lastModified: catalogTs, changeFrequency: "yearly", priority: 0.3 },
    // The capital hub is empty without its three chain and protocol benches; keep it out of the sitemap where they are not served.
    ...(["chain-bridged-tvl", "chain-stablecoin-flow", "protocol-pf-ratio"].some(isDevOnlyBench)
      ? []
      : [
          {
            url: `${SITE.url}/capital`,
            // Its own members, not the whole catalogue: a spec edit elsewhere must not move this hub.
            lastModified: newestEditorial(
              ["chain-bridged-tvl", "chain-stablecoin-flow", "protocol-pf-ratio", "perp-pf-ratio", "pm-open-interest"].map((s) => `bench:${s}`),
              pageMtime("capital/page.tsx"),
            ),
            changeFrequency: "hourly" as const,
            priority: 0.9,
          },
        ]),
    { url: `${SITE.url}/mcp`, lastModified: pageMtime("mcp/page.tsx"), changeFrequency: "monthly", priority: 0.8 },
    ...(isDevOnlyRoute("/speedtest-rpc")
      ? []
      : [{ url: `${SITE.url}/speedtest-rpc`, lastModified: pageMtime("speedtest-rpc/page.tsx"), changeFrequency: "monthly" as const, priority: 0.8 }]),
    ...(["/privacy-coins", "/privacy-coins/monero", "/privacy-coins/zcash-shielded"] as const).flatMap((p) =>
      isDevOnlyRoute(p)
        ? []
        : [{ url: `${SITE.url}${p}`, lastModified: pageMtime(`${p.slice(1)}/page.tsx`), changeFrequency: "hourly" as const, priority: 0.8 }],
    ),
    ...(isDevOnlyRoute("/rpc-map")
      ? []
      : [{ url: `${SITE.url}/rpc-map`, lastModified: pageMtime("rpc-map/page.tsx"), changeFrequency: "daily" as const, priority: 0.8 }]),
    // Guarded on the BENCH as well as the route: the hub has nothing to show
    // without bench 284, and the two are meant to un-gate together.
    ...(isDevOnlyRoute("/trading-agents") || isDevOnlyBench("trading-agent-alpha")
      ? []
      : [
          {
            url: `${SITE.url}/trading-agents`,
            lastModified: newestEditorial(
              ["bench:trading-agent-alpha"],
              pageMtime("trading-agents/page.tsx"),
            ),
            changeFrequency: "daily" as const,
            priority: 0.9,
          },
        ]),
    { url: `${SITE.url}/docs`, lastModified: pageMtime("docs/page.tsx"), changeFrequency: "monthly", priority: 0.8 },
    {
      url: `${SITE.url}${REQUEST_PAGE_PATH}`,
      lastModified: pageMtime("api-access/page.tsx"),
      changeFrequency: "monthly",
      priority: 0.5,
    },
    { url: `${SITE.url}/contact`, lastModified: pageMtime("contact/page.tsx"), changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/fee-compare`, lastModified: pageMtime("fee-compare/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/tools`, lastModified: pageMtime("tools/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/tools/perp-cost`, lastModified: pageMtime("tools/perp-cost/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/benchmarks/high-leverage`, lastModified: pageMtime("benchmarks/high-leverage/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/methodology`, lastModified: pageMtime("methodology/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/contribute`, lastModified: pageMtime("contribute/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/partners`, lastModified: pageMtime("partners/page.tsx"), changeFrequency: "monthly", priority: 0.7 },
    { url: `${SITE.url}/badges`, lastModified: catalogTs, changeFrequency: "daily", priority: 0.7 },
    { url: `${SITE.url}/about`, lastModified: pageMtime("about/page.tsx"), changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/team`, lastModified: pageMtime("team/page.tsx"), changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/press`, lastModified: pageMtime("press/page.tsx"), changeFrequency: "monthly", priority: 0.4 },
    { url: `${SITE.url}/compare`, lastModified: pageMtime("compare/page.tsx"), changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE.url}/alternatives`, lastModified: pageMtime("alternatives/page.tsx"), changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE.url}/answers`, lastModified: catalogTs, changeFrequency: "weekly", priority: 0.7 },
    { url: `${SITE.url}/chains`, lastModified: catalogTs, changeFrequency: "weekly", priority: 0.7 },
  ];
}

/** Last-resort sitemap, returned when even buildFullSitemap throws.
 *  Emits the static hubs + every chain hub + every answer URL because
 *  those three paths are filesystem driven and never depend on KV.
 *  Only emits /chains/<slug> when a matching bench YAML exists on disk
 *  (convention: <slug>-rpc.yml) so chains without bench pages don't
 *  land in the sitemap and fail the smoke gate. */
async function buildStaticFallback(): Promise<MetadataRoute.Sitemap> {
  const answers = await safeLoad<Answer[]>(
    "answers (fallback)",
    () => loadAllAnswers(),
    [],
  );
  const benchesDir = path.join(process.cwd(), "benchmarks");
  const chainRoutes: MetadataRoute.Sitemap = CHAINS.flatMap((c) => {
    // Only emit the chain hub when a known bench YAML exists for it.
    // Convention: <chain-slug>-rpc.yml is the primary match.
    const hasRpc = (() => {
      try { readFileSync(path.join(benchesDir, `${c.slug}-rpc.yml`)); return true; } catch { return false; }
    })();
    if (!hasRpc) return [];
    return [{
      url: `${SITE.url}/chains/${c.slug}`,
      lastModified: BUILD_TIME,
      changeFrequency: "daily" as const,
      priority: 0.85,
    }];
  });
  const fallback: MetadataRoute.Sitemap = [
    ...staticHubRoutes(BUILD_TIME),
    ...chainRoutes,
    ...answers.map((a) => ({
      url: `${SITE.url}/answers/${a.slug}`,
      lastModified: BUILD_TIME,
      changeFrequency: "daily" as const,
      priority: 0.85,
    })),
  ];
  return fallback;
}

async function buildFullSitemap(): Promise<MetadataRoute.Sitemap> {
  // Load slim sitemap blob (~50 KB) and filesystem-derived data in parallel.
  const [sitemapBlob, alternatives, answers, perpMarkets] = await Promise.all([
    safeLoad("sitemap-blob", () => loadSitemapBlob(), null),
    safeLoad<Awaited<ReturnType<typeof loadAllAlternatives>>>(
      "alternatives",
      () => loadAllAlternatives(),
      [],
    ),
    safeLoad<Answer[]>("answers", () => loadAllAnswers(), []),
    safeLoad("perp-markets-index", () => fetchPerpMarketsIndex(), null),
  ]);

  // If the blob is unavailable fall through to buildStaticFallback via the
  // caller's catch. This keeps parity with the old getBenchmarksSafe path.
  if (!sitemapBlob) throw new Error("[sitemap] sitemap-blob unavailable, falling back");

  const blobBenches: SitemapBench[] = sitemapBlob.benches;
  const providerSlugs: string[] = sitemapBlob.providerSlugs;
  const hlBuilderSlugSet = new Set(sitemapBlob.hlBuilderSlugs);

  // catalogTs: max lastRunAt across all blob benches.
  const catalogLastRun = blobBenches.reduce<Date>((acc, b) => {
    if (!b.lastRunAt) return acc;
    const t = new Date(b.lastRunAt);
    return t > acc ? t : acc;
  }, new Date(0));
  // Hubs and lists: the newest editorial change among the live benches
  // (a spec edited, a bench added), not the last data run.
  const catalogTs = newestEditorial(
    blobBenches.map((b) => `bench:${b.slug}`),
    catalogLastRun.getTime() > 0 ? catalogLastRun : BUILD_TIME,
  );

  const benchBySlug = new Map(blobBenches.map((b) => [b.slug, b]));

  const alternativeLastRun = new Map<string, Date>();
  for (const alt of alternatives) {
    alternativeLastRun.set(alt.slug, newestEditorial([`alt:${alt.slug}`, `bench:${alt.benchmark}`], catalogTs));
  }


  // The home page and the hourly or daily hubs render live numbers, so
  // their content does change every day even when no spec does. With the
  // editorial stamp alone the newest lastmod in the sitemap sat 35 hours
  // back, and Bing Webmaster Tools flagged the sitemap as not refreshed
  // daily (2026-11-12). Those hubs take the UTC day of the newest data run
  // when it is later; bench, product and compare URLs keep their
  // editorial stamp, and the day floor keeps the hubs from churning on
  // every request.
  const lastRunDay = new Date(
    Date.UTC(
      catalogLastRun.getUTCFullYear(),
      catalogLastRun.getUTCMonth(),
      catalogLastRun.getUTCDate(),
    ),
  );
  const liveHubTs =
    catalogLastRun.getTime() > 0 && lastRunDay > catalogTs ? lastRunDay : catalogTs;
  const staticRoutes = staticHubRoutes(catalogTs).map((e) =>
    e.lastModified === catalogTs &&
    (e.changeFrequency === "hourly" || e.changeFrequency === "daily")
      ? { ...e, lastModified: liveHubTs }
      : e,
  );

  // Benchmark routes. Blob benches are already filtered to live+live by
  // the worker. We still drop REMOVED_BENCH_SLUGS (middleware 410s them).
  // Benches this build serves: the worker publishes from dev, so the blob
  // carries specs a production checkout may not have yet (arc-rpc and
  // robinhood-rpc were listed in the production sitemap while 404ing,
  // audit 2026-09-21).
  const servedSpecs = await getSpecs();
  const servedSlugs = new Set(servedSpecs.map((s) => s.slug));
  // A chain RPC page this build's spec gives fewer than THIN_RPC_MIN_RESULTS
  // providers renders noindex whatever the data (isThinRpcBench), and the
  // blob cannot tell: the worker builds from dev, where the same bench can
  // declare more. aptos-rpc has 2 providers on main and 3 on dev; the smoke
  // test drew it and rolled production back (2026-11-23).
  const thinBySpec = new Set(
    servedSpecs
      .filter((s) => s.category === "RPCs" && (s.providers?.length ?? 0) < THIN_RPC_MIN_RESULTS)
      .map((s) => s.slug),
  );
  // Same reasoning for the per-chain sub-pages: the blob's perChainSlugs
  // come from the worker's checkout, so a chain this build dropped from a
  // bench (Blast, 2026-10-13) stayed listed until the worker was rebuilt,
  // while the page 308s to the parent. The smoke test rolled the deploy
  // back over exactly that. List only chains this build's spec declares.
  const servedChains = new Map(
    servedSpecs.map((s) => [
      s.slug,
      new Set((s.per_chain_explainer ?? []).map((e) => canonicalChainSlug(e.slug))),
    ]),
  );
  const benchmarkRoutes: MetadataRoute.Sitemap = blobBenches.flatMap((b) => {
    if (REMOVED_BENCH_SLUGS.has(b.slug)) return [];
    if (!servedSlugs.has(b.slug)) return [];
    // The worker publishes every dev bench; production must not list a
    // page it does not serve.
    if (isDevOnlyBench(b.slug)) return [];
    if (thinBySpec.has(b.slug)) return [];
    // Expired pages render noindex; never list them even if the blob still
    // carries them. Any bench, not just chain RPC ones — a bench below
    // quorum keeps serving its last good render, and after a week that
    // render must not be advertised to crawlers.
    if (isExpiredPage(b)) return [];
    // Editorial change only. lastRunAt is a data timestamp, not a page
    // change; with an empty manifest it stamped 857 of 879 entries with
    // one day on production (2026-09-19). Fall back to the page module's
    // mtime so a missing manifest degrades to "the template changed".
    const last = newestEditorial([`bench:${b.slug}`], pageMtime("benchmarks/[slug]/page.tsx"));
    const entries: MetadataRoute.Sitemap = [
      {
        url: `${SITE.url}/benchmarks/${b.slug}`,
        lastModified: last,
        changeFrequency: "hourly",
        priority: 0.95,
      },
    ];
    // Per-chain sub-pages. The blob carries perChainSlugs which are the
    // slugs from perChainExplainer that the worker already validated
    // against results and chain dimensions.
    for (const chainSlug of b.perChainSlugs) {
      const canon = canonicalChainSlug(chainSlug);
      if (!servedChains.get(b.slug)?.has(canon)) continue;
      entries.push({
        url: `${SITE.url}/benchmarks/${b.slug}/${canon}`,
        lastModified: last,
        changeFrequency: "hourly",
        priority: 0.85,
      });
    }
    return entries;
  });

  // Provider routes. Since 2026-09-17 /products/<slug> is the one page per
  // product, so HL builders and perp venues are listed here (their old
  // /hyperliquid/<slug> and /perp/<slug> URLs 308 to it and must not be
  // in the sitemap). Older worker blobs pre-filtered those slugs out of
  // providerSlugs; union them back in from hlBuilderSlugs and the perp
  // pill set so the sitemap does not depend on the worker's build.
  // Only list product pages this build can actually serve. The blob is
  // produced by the worker from its own checkout, so it can name providers
  // that a spec on THIS branch does not declare yet; /products/<slug> then
  // 404s and the deploy's sitemap smoke blocks the release (2026-09-08:
  // /products/serialized, declared on dev, listed in prod's sitemap).
  const declaredProviderSlugs = new Set<string>();
  // provider slug -> manifest keys of the live benches that declare it,
  // for the product pages' lastmod below.
  const benchesByProvider = new Map<string, string[]>();
  const liveBenchSlugs = new Set(blobBenches.map((b) => b.slug));
  // Providers of another access cohort on a live tier-dimensioned bench
  // (the keyed RPC providers): the worker's providerSlugs come from the
  // headline blob's rows, public only, so quicknode and chainstack were
  // missing from the sitemap while their product pages rendered.
  const cohortProviderSlugs = new Set<string>();
  for (const spec of await getSpecs()) {
    const tiers = spec.dimensions?.tier ?? [];
    for (const p of spec.providers ?? []) {
      declaredProviderSlugs.add(p.slug);
      if (liveBenchSlugs.has(spec.slug)) {
        const list = benchesByProvider.get(p.slug) ?? [];
        list.push(`bench:${spec.slug}`);
        benchesByProvider.set(p.slug, list);
        if (tiers.length > 0 && p.tier && p.tier !== tiers[0].value) cohortProviderSlugs.add(p.slug);
      }
    }
  }
  for (const entry of Object.values(PROVIDER_REGISTRY)) {
    if (entry.parent) declaredProviderSlugs.add(entry.parent);
  }
  const candidateSlugs = [
    ...new Set([...providerSlugs, ...hlBuilderSlugSet, ...PERP_PRODUCT_PILL_SLUGS, ...cohortProviderSlugs]),
  ];
  // Alias slugs 308 to their canonical product page (btc-usd -> bitcoin,
  // arc-quicknode -> quicknode, base-official -> base); 19 of them sat in
  // the sitemap as "Page with redirect" (release audit 2026-09-24). The
  // same resolver the page runs decides.
  // Drop aliased profiles before anything reads this list.
  //
  // getProviders() folds aliases when it builds from bench rows, but a stale
  // store keeps rows under the old slug and so keeps the aliased profile
  // alive until the store refreshes. Two sitemap sections then advertise URLs
  // the app redirects away from: the product routes below treat the slug as
  // canonical and skip the redirect check, and adHocPairs() builds /compare
  // pairs out of it. That is how the four `-cold` slugs, folded into their
  // vendor on 2026-10-09, left ten redirecting URLs in the sitemap and failed
  // the deploy smoke gate, which rolled prod back.
  //
  // Filtering here fixes both sections at once, from the alias table rather
  // than from whatever the store still holds, and covers every future alias.
  const allProfiles = await safeLoad("providers", () => getProviders(), [] as ProviderProfile[]);
  const profiles = allProfiles.filter(
    (p) => canonicalize(p.slug).slug === p.slug.toLowerCase(),
  );
  const canonicalProfileSlugs = new Set(profiles.map((p) => p.slug));
  const redirectingSlugs = new Set<string>();
  // Slugs the product page cannot serve: getProvider() resolves nothing,
  // so /products/<slug> answers 404. cohortProviderSlugs comes from the
  // specs, not from the profiles, so a provider declared on a secondary
  // tier with no rows of its own (shyft on rpc-cost, solana-foundation on
  // rpc-free-tier) was listed while 404ing, and the deploy smoke rolled
  // prod back on 2026-10-19 the day its sample drew them.
  const unservableSlugs = new Set<string>();
  for (const slug of candidateSlugs) {
    if (canonicalProfileSlugs.has(slug)) continue;
    const resolved = await getProvider(slug).catch(() => undefined);
    if (!resolved) unservableSlugs.add(slug);
    else if (resolved.slug.toLowerCase() !== slug.toLowerCase()) redirectingSlugs.add(slug);
  }
  const validatedSlugs = candidateSlugs.filter((slug) => {
    if (!declaredProviderSlugs.has(slug)) return false;
    if (redirectingSlugs.has(slug)) return false;
    if (unservableSlugs.has(slug)) return false;
    // Same blacklist as the product index: hex builder addresses and dead
    // composite slugs 404 on /products/<slug> (nine 0x... URLs in the
    // production sitemap failed the deploy smoke on 2026-09-21; they are
    // declared providers of hyperliquid-frontends, so the spec check let
    // them through).
    if (isBlacklistedSlug(slug)) return false;
    // Chains canonicalize to /chains/<slug>, except the perp venues that
    // are also chains (hyperliquid, dydx): their product page is its own
    // entity and self-canonical.
    if (CHAIN_BY_SLUG.has(slug) && !PERP_PRODUCT_PILL_SLUGS.has(slug)) return false;
    if (REMOVED_PRODUCT_SLUGS.has(slug)) return false;
    return true;
  });

  // A product page changes when one of the specs that name the provider
  // changes (cohort, copy) or when a bench is added; the newest such spec
  // is its lastmod. Providers no live bench names (registry-only pages)
  // take the registry file's last change: with catalogTs, one spec edit
  // restamped 41 unrelated product URLs (2026-09-19).
  const registryTs = newestEditorial(["provider-registry"], pageMtime("products/[slug]/page.tsx"));
  const providerRoutes: MetadataRoute.Sitemap = validatedSlugs.map((slug) => ({
    url: `${SITE.url}/products/${slug}`,
    lastModified: newestEditorial(benchesByProvider.get(slug) ?? [], registryTs),
    changeFrequency: "daily",
    priority: 0.85,
  }));

  const alternativeRoutes: MetadataRoute.Sitemap = alternatives
    .filter((alt) => benchBySlug.has(alt.benchmark))
    .map((alt) => ({
      url: `${SITE.url}/alternatives/${alt.slug}`,
      lastModified: alternativeLastRun.get(alt.slug) ?? catalogTs,
      changeFrequency: "daily",
      priority: 0.85,
    }));

  const answerRoutes: MetadataRoute.Sitemap = answers
    .filter((a) => benchBySlug.has(a.benchmark) && !isDevOnlyBench(a.benchmark))
    .map((a) => {
      const last = newestEditorial([`answer:${a.slug}`, `bench:${a.benchmark}`], catalogTs);
      return {
        url: `${SITE.url}/answers/${a.slug}`,
        lastModified: last,
        changeFrequency: "daily" as const,
        priority: 0.85,
      };
    });

  // Chain hub routes. Use chainDimensions from the blob to determine
  // which chains have active benches, mirroring getBenchmarksForChain logic.
  const chainsWithBenches = new Set<string>();
  const blobSlugs = new Set(blobBenches.map((b) => b.slug));
  for (const b of blobBenches) {
    for (const chainSlug of b.chainDimensions) {
      chainsWithBenches.add(canonicalChainSlug(chainSlug));
    }
  }
  // Same slug convention as getBenchmarksForChain: `<chain>-rpc` benches
  // carry the chain in their slug, not in a dimension.
  for (const c of CHAINS) {
    if (blobSlugs.has(`${c.slug}-rpc`)) chainsWithBenches.add(c.slug);
  }
  const chainRoutes: MetadataRoute.Sitemap = CHAINS.flatMap((c) => {
    if (!chainsWithBenches.has(c.slug)) return [];
    // lastRunAt: max over benches that touch this chain.
    const last = newestEditorial(
      blobBenches
        .filter((b) => b.chainDimensions.includes(c.slug) || b.chainDimensions.map(canonicalChainSlug).includes(c.slug))
        .map((b) => `bench:${b.slug}`),
      catalogTs,
    );
    return [{
      url: `${SITE.url}/chains/${c.slug}`,
      lastModified: last,
      changeFrequency: "daily" as const,
      priority: 0.85,
    }];
  });

  // Compare routes. When using the slim blob we emit only COMPARE_PAIRS
  // (curated editorial pairs). Ad-hoc pair generation requires full
  // ProviderProfile data from getBenchmarksSafe() which is the 4 MB blob
  // we're avoiding. The curated pairs cover the high-value compare URLs.
  const compareRoutes: MetadataRoute.Sitemap = COMPARE_PAIRS.map((pair) => ({
    url: `${SITE.url}/compare/${pair.slug}`,
    lastModified: newestEditorial(["compare-pairs"], catalogTs),
    changeFrequency: "weekly" as const,
    priority: 0.7,
  }));
  // Ad hoc pairs above the live-shared floor (the same enumeration the
  // /compare index links, so none is an orphan). They come from the
  // provider index the worker publishes (providers.json, about 1 MB,
  // memoized), not the aggregate blob. lifi-vs-relay ranked at 4.0 with
  // no sitemap entry (2026-09-19); 383 compare URLs carried impressions
  // against 19 listed. lastmod: the newest spec among the shared benches.
  const curatedCompareSlugs = new Set(COMPARE_PAIRS.map((p) => p.slug));
  const benchSlugsByProvider = new Map(
    profiles.map((p) => [p.slug, new Set(p.appearances.map((a) => a.benchmark.slug))]),
  );
  const appearancesByProvider = new Map(profiles.map((p) => [p.slug, p.appearances]));
  // Same predicate as the link graph: a pair the pages would not link
  // (asset-vs-asset RWA pairs, noindexed) does not go in the sitemap either
  // (release audit 2026-09-24: six such URLs).
  const adHocCompareRoutes: MetadataRoute.Sitemap = adHocPairs(profiles)
    .filter((pair) => !curatedCompareSlugs.has(pair.slug))
    .filter((pair) => isPairLinkable(pair.slug, appearancesByProvider.get(pair.a) ?? [], appearancesByProvider.get(pair.b) ?? []))
    .map((pair) => {
      const aB = benchSlugsByProvider.get(pair.a) ?? new Set<string>();
      const shared = [...(benchSlugsByProvider.get(pair.b) ?? [])].filter((s) => aB.has(s));
      return {
        url: `${SITE.url}/compare/${pair.slug}`,
        lastModified: newestEditorial(shared.map((s) => `bench:${s}`), pageMtime("compare/[slug]/page.tsx")),
        changeFrequency: "weekly" as const,
        priority: 0.6,
      };
    });

  // Category hub pages. Filter to categories that have live benches.
  // Exclude REMOVED_BENCH_SLUGS so benches with stale Redis data (410 on
  // prod) don't keep their category hub alive in the sitemap, and benches
  // this build does not serve: the blob comes from dev, so a category whose
  // only bench is new on dev was listed on production while its hub 404'd
  // (/benchmarks/category/wallets, bench 309, audit 2026-10-29). Same guard
  // as the bench routes above.
  const activeBlobBenches = blobBenches.filter(
    (b) => !REMOVED_BENCH_SLUGS.has(b.slug) && servedSlugs.has(b.slug) && !isDevOnlyBench(b.slug),
  );
  const liveCategoryLabels = new Set(activeBlobBenches.map((b) => b.category));
  const categoryRoutes: MetadataRoute.Sitemap = CATEGORIES
    .filter((c) => liveCategoryLabels.has(c.label))
    .map((c) => {
      const catBenches = activeBlobBenches.filter((b) => b.category === c.label);
      const last = newestEditorial(catBenches.map((b) => `bench:${b.slug}`), catalogTs);
      return {
        url: `${SITE.url}/benchmarks/category/${c.slug}`,
        lastModified: last,
        changeFrequency: "weekly" as const,
        priority: 0.6,
      };
    });

  return [
    ...staticRoutes,
    ...reportsRoutes(),
    ...benchmarkRoutes,
    ...providerRoutes,
    ...alternativeRoutes,
    ...answerRoutes,
    ...chainRoutes,
    ...categoryRoutes,
    ...compareRoutes,
    ...adHocCompareRoutes,
    ...perpMarketRoutes(perpMarkets, liveHubTs),
  ];
}

function perpMarketRoutes(
  read: ScreenRead<MarketsIndex> | null,
  lastModified: Date,
): MetadataRoute.Sitemap {
  const readable = read?.state === "live" || read?.state === "delayed";
  const markets = readable ? read.screen.markets : [];
  return markets.filter(isIndexedMarket).map((m) => ({
    url: `${SITE.url}${perpMarketHref(m.slug)}`,
    lastModified,
    changeFrequency: "hourly" as const,
    priority: 0.5,
  }));
}

export async function buildSitemap(): Promise<MetadataRoute.Sitemap> {
  try {
    // 75 s: smoke-test per-attempt timeout is 90 s (getTextWithRetry in
    // scripts/sitemap-smoke.mjs). The JS deadline must fire with enough
    // time left for buildStaticFallback() to return before that 90 s
    // window closes. FETCH_TIMEOUT_MS on /api/aggregate is 65 s, so the
    // worst-case aggregate-only path is ~65 s; 75 s gives 10 s of buffer
    // before the full build falls back. maxDuration on the route is 300 s,
    // so the process exits cleanly (~76 s) long before the platform SIGKILL.
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("sitemap build timeout")), 75_000),
    );
    // Attach a no-op .catch() to prevent unhandled-rejection crashes if
    // buildFullSitemap() rejects AFTER the race has already settled (via
    // timeout). Without this, the orphaned promise's rejection propagates
    // to Node's unhandledRejection handler and Vercel returns 500 even
    // though we already sent a 200 static fallback.
    const full = buildFullSitemap();
    full.catch(() => {});
    return await Promise.race([full, timeout]);
  } catch (err) {
    console.warn(
      "[sitemap] full build threw or timed out, returning static fallback:",
      err,
    );
    return buildStaticFallback();
  }
}

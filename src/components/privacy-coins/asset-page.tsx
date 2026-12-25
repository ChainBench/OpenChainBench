/**
 * /privacy-coins/monero and /privacy-coins/zcash-shielded: one asset, its
 * route picker, its KPIs and its benches. Every number is read from the
 * privacy hub data; a KPI with no ranked or measured value is left out.
 */

import Link from "next/link";
import type { Metadata } from "next";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd, buildFaqPageJsonLd } from "@/lib/jsonld";
import { datedCollectionLd } from "@/lib/hub-dates";
import { SITE } from "@/data/site";
import { PRIVACY_BENCHES, PRIVACY_ROUTES, routeFacts, type PrivacyAsset } from "@/data/privacy-routes";
import { THOR_XMR_STEPS, type PrivacyHubData } from "@/lib/privacy-hub";
import { rankCohort } from "@/lib/privacy-best-route";
import {
  ASSET_PAGE,
  bestOf,
  cellRows,
  deepestBook,
  fastestApi,
  ms,
  largestUnder1Pct,
  mostAvailable,
  offersFor,
  pct,
  quotingRoutes,
  rankedCount,
  routeName,
  share,
  usd,
} from "@/lib/privacy-view";
import { AccessExplainer, OnChainExplainer } from "@/components/privacy-coins/access-explainer";
import { PrivacyRoutePicker } from "@/components/privacy-route-picker";
import { ProviderLogo } from "@/components/provider-logo";
import {
  AssetSwitch,
  IncidentList,
  BenchGrid,
  Faq,
  KpiGrid,
  MethodNote,
  OrchardCards,
  RefChips,
  SwapVenues,
  ThorSteps,
  VisibilityTable,
  WrappedList,
  type KpiItem,
} from "@/components/privacy-coins/sections";

type SP = { [key: string]: string | string[] | undefined };
type Amount = "25" | "100" | "1000" | "10000";

export function initialCase(sp: SP, asset: PrivacyAsset) {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k])?.toString();
  const a = one("asset")?.toUpperCase();
  const m = one("amount");
  return {
    asset: (a === "ZEC" || a === "XMR" ? a : asset) as PrivacyAsset,
    kind: (one("kind") === "sell" ? "sell" : "buy") as "buy" | "sell",
    amount: (m === "25" || m === "100" || m === "10000" ? m : "1000") as Amount,
  };
}

const COPY: Record<PrivacyAsset, { title: string; h1: string; lede: string; buyBench: string; sellBench: string; pickerTitle: string }> = {
  XMR: {
    title: "Swap Monero (XMR): best rate, fees and speed by route, live",
    h1: "Swap Monero at the best rate. Every route, measured live.",
    lede:
      "Atomic swaps, peer-to-peer escrow, instant exchanges and order books, asked the same question every ten minutes at $25, $100, $1,000 and $10,000, every fee included, against one reference price.",
    buyBench: "buy-monero",
    sellBench: "sell-monero",
    pickerTitle: "Best Monero swap route: rate, fees, speed, uptime, liquidity",
  },
  ZEC: {
    title: "Shielded Zcash (ZEC): every route, rate and KPI, live",
    h1: "Buy shielded Zcash at the best rate. Every route, measured live.",
    lede:
      "A buy counts only where the route pays a unified address with one Orchard receiver and nothing transparent, tested every hour against a transparent control. Sales are priced on every route that takes ZEC.",
    buyBench: "buy-zcash-shielded",
    sellBench: "sell-zcash",
    pickerTitle: "Best shielded Zcash route: rate, fees, speed, uptime, liquidity",
  },
};

function clip(t: string, n = 158) {
  if (t.length <= n) return t;
  const cut = t.slice(0, n);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** Leader first, so the measured answer survives a search snippet. */
function describe(hub: PrivacyHubData | null, asset: PrivacyAsset) {
  const c = COPY[asset];
  const noAcc = bestOf(hub, asset, "buy", "1000", "no_account");
  const acc = bestOf(hub, asset, "buy", "1000", "account");
  const parts: string[] = [];
  if (asset === "XMR") {
    if (noAcc) parts.push(`Best rate to buy $1,000 of XMR without an account: ${routeName(noAcc.route)}, ${pct(noAcc.costBps)} all-in.`);
    if (acc) parts.push(`On an exchange: ${routeName(acc.route)}, ${pct(acc.costBps)}.`);
    parts.push("Every route and fee, $25 to $10,000, live.");
  } else {
    if (noAcc) parts.push(`Best rate for $1,000 of ZEC to a shielded Orchard address: ${routeName(noAcc.route)}, ${pct(noAcc.costBps)} all-in.`);
    parts.push("Which routes pay shielded, what selling costs, every fee, live.");
  }
  return { title: c.title, description: clip(parts.join(" ")) };
}

export function assetMetadata(hub: PrivacyHubData | null, asset: PrivacyAsset): Metadata {
  return pageMetadata({ path: ASSET_PAGE[asset].path, ...describe(hub, asset) });
}

/** Questions answered from the live data; a question whose answer is not
 *  measured right now is left out rather than answered vaguely. */
function b100(hub: PrivacyHubData | null, asset: PrivacyAsset) {
  return bestOf(hub, asset, "buy", "100", "no_account");
}

function faqs(hub: PrivacyHubData | null, asset: PrivacyAsset) {
  const out: { q: string; a: string }[] = [];
  const b = (k: "buy" | "sell", c: "no_account" | "account") => bestOf(hub, asset, k, "1000", c);
  const nm = asset === "XMR" ? "Monero" : "shielded Zcash";
  const bn = b("buy", "no_account");
  if (bn)
    out.push({
      q: `What is the cheapest way to buy ${nm} without an account?`,
      a: `For $1,000 it is currently ${routeName(bn.route)} at ${pct(bn.costBps)} of the amount, every fee included, as a 24-hour median among ${rankedCount(hub, asset, "buy", "1000", "no_account")} ranked routes. Fixed fees weigh on small trades and depth on large ones, so the ranking changes with the amount.${asset === "ZEC" && routeFacts(bn.route)?.visibility?.amountPublic === "yes" ? ` What stays visible: ${routeFacts(bn.route)?.visibility?.note}.` : ""}`,
    });
  const ba = b("buy", "account");
  if (ba)
    out.push({
      q: `What is the cheapest exchange to buy ${nm}?`,
      a: `With an account, ${routeName(ba.route)} at ${pct(ba.costBps)} for $1,000, taker and withdrawal fees included.`,
    });
  const sn = b("sell", "no_account");
  if (sn) out.push({ q: `What is the cheapest way to sell ${asset === "XMR" ? "Monero" : "Zcash"}?`, a: `Without an account, ${routeName(sn.route)} at ${pct(sn.costBps)} for $1,000, every fee included.` });
  const big = largestUnder1Pct(hub, asset, "buy", "account");
  if (big)
    out.push({
      q: `Where can I buy a large amount of ${asset === "ZEC" ? "shielded ZEC" : "XMR"}?`,
      a: `On an exchange order book, ${routeName(big.route)} takes ${usd(big.usd)} for under 1 percent all-in, the largest exact figure measured${routeFacts(big.route)?.eea.state === "no" ? ` (${routeName(big.route)} does not offer ${asset} in the EEA)` : ""}. Routes without an account are asked up to $10,000 only, so their sizes are lower bounds.`,
    });
  const cohortNames = (co: "no_account" | "account") =>
    PRIVACY_ROUTES.filter((r) => r.cohort === co && r.assets.includes(asset) && quotingRoutes(hub, asset).has(r.slug)).map((r) => r.name);
  const na = cohortNames("no_account");
  const ac = cohortNames("account");
  if (na.length || ac.length)
    out.push({
      q: `Which ${asset === "XMR" ? "Monero" : "Zcash"} routes need an account (KYC)?`,
      a: `${ac.length ? `Exchanges need an account and, under their terms, identity verification: ${ac.join(", ")}. ` : ""}${na.length ? `These routes quote and swap without an account: ${na.join(", ")}. Instant exchanges among them hold the funds during the swap and their terms can reserve the right to ask for documents on a given swap; ChangeNOW's terms make KYC mandatory for EU residents.` : ""}`,
    });
  out.push(
    asset === "XMR"
      ? {
          q: "Is a Monero swap private?",
          a: "On the Monero chain, sender, receiver and amount are hidden by default. The other leg (BTC, ETH or a stablecoin) stays public on its own chain, and the route sees the addresses and amounts you give it; an exchange also knows the account holder.",
        }
      : {
          q: "Is a shielded Zcash swap private?",
          a: "A payment to a shielded Orchard address hides sender, receiver and amount; a transparent address is public like Bitcoin. The other leg stays public on its own chain, the route sees what you give it, and some routes make the payout amount readable even on a shielded payment (flagged on their row).",
        },
  );
  if (asset === "XMR")
    out.push({
      q: "Where can I buy Monero in Europe?",
      a: "No exchange in the European Economic Area listed XMR on 2026-12-24: Kraken stopped offering it to EEA clients on 2024-10-31, and Binance, KuCoin and MEXC delisted it. Routes without an account set their own terms; ChangeNOW's terms make KYC mandatory for EU residents.",
    });
  if (asset === "ZEC") {
    const yes = (hub?.zecAddresses ?? []).filter((z) => z.verdict === true).map((z) => routeName(z.route));
    const no = (hub?.zecAddresses ?? []).filter((z) => z.verdict === false).map((z) => routeName(z.route));
    if (yes.length || no.length)
      out.push({
        q: "Which routes pay Zcash to a shielded address?",
        a: `In the hourly test of an Orchard-only unified address${yes.length ? `, ${yes.join(", ")} accepted it` : ""}${no.length ? `${yes.length ? " and" : ","} ${no.join(", ")} refused it` : ""}, each while accepting a transparent control. Among exchanges, Gemini documents shielded withdrawals.`,
      });
    out.push({
      q: "Does a u1 address mean my Zcash arrives shielded?",
      a: "Not necessarily. A unified address can carry a transparent receiver, and a route that only pays transparent addresses can accept it and pay that part. That is why the test address here has one Orchard receiver and nothing else.",
    });
  }
  return out;
}

export function PrivacyAssetPage({ hub, asset, initial }: { hub: PrivacyHubData | null; asset: PrivacyAsset; initial: ReturnType<typeof initialCase> }) {
  const page = ASSET_PAGE[asset];
  const c = COPY[asset];
  const other: PrivacyAsset = asset === "XMR" ? "ZEC" : "XMR";
  const url = `${SITE.url}${page.path}`;
  const { description } = describe(hub, asset);
  const b = (k: "buy" | "sell", co: "no_account" | "account") => bestOf(hub, asset, k, "1000", co);
  const best = { buyNo: b("buy", "no_account"), buyAcc: b("buy", "account"), sellNo: b("sell", "no_account"), sellAcc: b("sell", "account") };
  const upNo = mostAvailable(hub, asset, "no_account");
  const upTies = upNo
    ? Object.entries(hub?.availability ?? {}).filter(([k, v]) => k.endsWith(`|${asset}|buy`) && v.cohort === "no_account" && Math.abs(v.share - upNo.share) < 0.0005).length
    : 0;
  const big = largestUnder1Pct(hub, asset, "buy", "no_account");
  const bigAcc = largestUnder1Pct(hub, asset, "buy", "account");
  const bigAny = largestUnder1Pct(hub, asset, "buy", "no_account", true);
  const deep = deepestBook(hub, asset);
  const live = quotingRoutes(hub, asset);
  const routesLive = live.size;
  const liveNo = [...live].filter((r) => routeFacts(r)?.cohort === "no_account").length;
  const offersBuy = asset === "XMR" ? offersFor(hub, "XMR", "buy") : [];
  const offersSell = asset === "XMR" ? offersFor(hub, "XMR", "sell") : [];
  const offerTotal = offersBuy.reduce((s, r) => s + r.count, 0);
  const tested = (hub?.zecAddresses ?? []).filter((z) => z.verdict != null);
  const orchardYes = tested.filter((z) => z.verdict);
  const stepsDone = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] === true).length;
  const stepsRead = THOR_XMR_STEPS.some((s) => hub?.thorXmrSteps[s.id] != null);
  const wrapped = (hub?.wrapped ?? []).filter((w) => w.asset === asset);
  const closest = wrapped.slice().sort((x, y) => Math.abs(x.gapBps) - Math.abs(y.gapBps))[0];
  const dest = asset === "ZEC" ? " shielded" : "";

  // Fastest ranked route that announces a time, buy $1,000, either cohort.
  const fastest = (["no_account", "account"] as const)
    .flatMap((co) => rankCohort(cellRows(hub, asset, "buy", "1000", co)))
    .filter((r) => r.announcedS != null)
    .sort((x, y) => x.announcedS! - y.announcedS! || x.route.localeCompare(y.route))[0];
  const small = b100(hub, asset);
  const api = fastestApi(hub, asset);

  const kpis: (KpiItem | null)[] = [
    best.buyNo && { label: `Best rate, buy $1,000${dest} · no account`, value: routeName(best.buyNo.route), logo: best.buyNo.route, sub: `${pct(best.buyNo.costBps)} all-in${asset === "ZEC" && routeFacts(best.buyNo.route)?.visibility?.amountPublic === "yes" ? " · payout amount public" : ""}`, href: `/benchmarks/${c.buyBench}` },
    best.buyAcc && { label: `Best rate, buy $1,000${dest} · KYC exchange`, value: routeName(best.buyAcc.route), logo: best.buyAcc.route, sub: `${pct(best.buyAcc.costBps)} all-in`, href: `/benchmarks/${c.buyBench}` },
    best.sellNo && { label: "Best rate, sell $1,000 · no account", value: routeName(best.sellNo.route), logo: best.sellNo.route, sub: `${pct(best.sellNo.costBps)} all-in`, href: `/benchmarks/${c.sellBench}` },
    best.sellAcc && { label: "Best rate, sell $1,000 · KYC exchange", value: routeName(best.sellAcc.route), logo: best.sellAcc.route, sub: `${pct(best.sellAcc.costBps)} all-in`, href: `/benchmarks/${c.sellBench}` },
    small && { label: `Best rate, buy $100${dest} · no account`, value: routeName(small.route), logo: small.route, sub: `${pct(small.costBps)} all-in, fixed fees weigh most here`, href: `/benchmarks/${c.buyBench}?bucket=100` },
    fastest && { label: `Fastest, buy $1,000${dest}`, value: routeName(fastest.route), logo: fastest.route, sub: `${fastest.announcedS! < 90 ? `${Math.round(fastest.announcedS!)} s` : `${Math.round(fastest.announcedS! / 60)} min`} announced, ${pct(fastest.costBps)} all-in`, href: `/benchmarks/${c.buyBench}` },
    api && { label: "Fastest swap API, median", value: routeName(api.route), logo: api.route, sub: `${ms(api.ms)} to answer a quote, 24h`, href: `/benchmarks/${asset === "XMR" ? "monero" : "zcash"}-swap-api-latency` },
    upNo && { label: "Most available · no account", value: routeName(upNo.route), logo: upNo.route, sub: `${share(upNo.share)} of probes priced, 24h${upTies > 1 ? `, tied with ${upTies - 1} more` : ""}`, href: `/benchmarks/${asset === "XMR" ? "monero" : "zcash"}-route-availability` },
    big && { label: `Largest${dest} buy under 1% · no account`, value: `${big.method === "ladder" ? "≥ " : ""}${usd(big.usd)}`, logo: big.route, sub: `${routeName(big.route)}, 24h median`, href: `/benchmarks/${asset === "XMR" ? "monero" : "zcash"}-max-trade-size` },
    bigAcc && { label: `Largest${dest} buy under 1% · KYC exchange`, value: `${bigAcc.method === "ladder" ? "≥ " : ""}${usd(bigAcc.usd)}`, logo: bigAcc.route, sub: `${routeName(bigAcc.route)}, 24h median`, href: `/benchmarks/${asset === "XMR" ? "monero" : "zcash"}-max-trade-size` },
    deep && { label: "Deepest order book, ±1%", value: usd(deep.usd), logo: deep.route, sub: `${routeName(deep.route)}, both sides, now`, href: `/benchmarks/${asset === "XMR" ? "monero" : "zcash"}-order-book-depth` },
    routesLive ? { label: "Routes live", value: String(routesLive), sub: `${liveNo} without an account, ${routesLive - liveNo} with one, 24h`, href: `/benchmarks/${asset === "XMR" ? "monero" : "zcash"}-route-availability` } : null,
    asset === "XMR" && offerTotal ? { label: "Live swap and P2P offers", value: String(offerTotal), sub: "to buy XMR, on the no-account venues", href: "/benchmarks/monero-swap-liquidity" } : null,
    asset === "ZEC" && tested.length ? { label: "Accept an Orchard-only address", value: `${orchardYes.length} of ${tested.length}`, sub: `no-account routes tested hourly${orchardYes.length ? `: ${orchardYes.map((z) => routeName(z.route)).join(", ")}` : ""}`, href: "/benchmarks/zcash-shielded-address-support" } : null,
    closest ? { label: `Closest wrapped ${asset}`, value: closest.token, logo: closest.token.toLowerCase(), sub: `${closest.gapBps >= 0 ? "+" : ""}${pct(closest.gapBps)} vs native, now`, href: "/benchmarks/wrapped-privacy-coin-premium" } : null,
    asset === "XMR" && stepsRead ? { label: "Monero on THORChain", value: `${stepsDone} of ${THOR_XMR_STEPS.length} steps`, sub: "vault vote passed 2026-12-18", href: "#thor-h" } : null,
  ];

  const headline: Record<string, string | undefined> = {
    [c.buyBench]: best.buyNo ? `${routeName(best.buyNo.route)} · ${pct(best.buyNo.costBps)}` : undefined,
    [c.sellBench]: best.sellNo ? `${routeName(best.sellNo.route)} · ${pct(best.sellNo.costBps)}` : undefined,
    "zcash-shielded-address-support": tested.length ? `${orchardYes.length} of ${tested.length} accept Orchard` : undefined,
    [`${asset === "XMR" ? "monero" : "zcash"}-order-book-depth`]: deep ? `${routeName(deep.route)} · ${usd(deep.usd)}` : undefined,
    [`${asset === "XMR" ? "monero" : "zcash"}-route-availability`]: upNo ? `${routeName(upNo.route)} · ${share(upNo.share)}` : undefined,
    [`${asset === "XMR" ? "monero" : "zcash"}-max-trade-size`]: bigAny ? `${routeName(bigAny.route)} · ${bigAny.method === "ladder" ? "≥ " : ""}${usd(bigAny.usd)}` : undefined,
    [`${asset === "XMR" ? "monero" : "zcash"}-swap-api-latency`]: api ? `${routeName(api.route)} · ${ms(api.ms)}` : undefined,
    "wrapped-privacy-coin-premium": closest ? `${closest.token} ${closest.gapBps >= 0 ? "+" : ""}${pct(closest.gapBps)}` : undefined,
    "monero-swap-liquidity": offerTotal ? `${offerTotal} live offers to buy` : undefined,
  };

  const venues = [...new Set([...offersBuy, ...offersSell].map((r) => r.route))].map((route) => ({
    route,
    buy: offersBuy.find((r) => r.route === route)?.count ?? null,
    sell: offersSell.find((r) => r.route === route)?.count ?? null,
  }));

  const faq = faqs(hub, asset);
  const benches = PRIVACY_BENCHES.filter((x) => x.assets.includes(asset));
  const breadcrumbLd = {
    "@context": "https://schema.org",
    ...buildBreadcrumbJsonLd([
      { name: "Home", item: SITE.url },
      { name: "Privacy coins", item: `${SITE.url}/privacy-coins` },
      { name: page.name, item: url },
    ]),
  };
  const collectionLd = datedCollectionLd({
    path: page.path,
    url,
    name: c.title,
    description,
    itemList: {
      "@type": "ItemList",
      name: `${page.short} benchmarks`,
      numberOfItems: benches.length,
      itemListElement: benches.map((x, i) => ({ "@type": "ListItem", position: i + 1, name: x.title, url: `${SITE.url}/benchmarks/${x.slug}` })),
    },
    dateModified: hub?.asOf ?? null,
  });
  const faqLd = buildFaqPageJsonLd(faq, url, null, `${page.short}: questions`);

  return (
    <article
      className="mx-auto max-w-[1240px] px-4 sm:px-6 py-10 sm:py-14"
      style={{ background: `radial-gradient(1200px 380px at 0% 0%, ${page.accent}12, transparent)` }}
    >
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }} />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(collectionLd) }} />
      {faqLd && (
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(faqLd) }} />
      )}

      <nav aria-label="Breadcrumb" className="mb-4 text-[13px] text-ink-faint">
        <Link href="/privacy-coins" className="hover:text-ink underline-offset-4 hover:underline">Privacy coins</Link>
        <span className="mx-1.5">/</span>
        <span className="text-ink-soft">{page.name}</span>
      </nav>

      <AssetSwitch current={asset} />

      <header className="mb-10">
        <div className="flex items-center gap-2">
          <ProviderLogo slug={asset.toLowerCase()} name={page.short} size={30} />
          <p className="label-mono text-ink-faint ml-1">{page.name} · {benches.length} live benchmarks</p>
        </div>
        <h1 className="display mt-3 text-4xl sm:text-6xl leading-[1.02] text-ink max-w-4xl">{c.h1}</h1>
        <p className="mt-4 max-w-3xl text-base sm:text-lg text-ink-soft leading-snug">{c.lede}</p>
        <RefChips hub={hub} assets={[asset]} />
      </header>

      <KpiGrid items={kpis} />

      <PrivacyRoutePicker
        initial={initial}
        assets={[asset]}
        title={c.pickerTitle}
        cells={hub?.cells ?? {}}
        facts={PRIVACY_ROUTES}
        maxSize={hub?.maxSize ?? {}}
        refUSD={hub?.refUSD ?? {}}
        latencyMs={hub?.latencyMs ?? {}}
      />

      <AccessExplainer assets={[asset]} live={live} />

      <BenchGrid asset={asset} headline={headline} title={`The ${benches.length} ${page.short} benchmarks`} />

      <OnChainExplainer assets={[asset]} />

      {asset === "ZEC" && <OrchardCards hub={hub} />}
      {asset === "ZEC" && <VisibilityTable />}

      {asset === "XMR" ? (
        <section className="mb-14 grid gap-8 lg:grid-cols-2">
          <div className="space-y-10">
            <SwapVenues rows={venues} />
            <WrappedList hub={hub} asset={asset} />
          </div>
          <ThorSteps hub={hub} />
        </section>
      ) : (
        <div className="mb-14 max-w-3xl">
          <WrappedList hub={hub} asset={asset} />
        </div>
      )}

      <IncidentList assets={[asset]} />

      <Faq items={faq} />

      <Link
        href={ASSET_PAGE[other].path}
        className="group flex items-center justify-between rounded-2xl border border-ink/10 bg-paper p-5 hover:border-ink/25"
      >
        <span className="flex items-center gap-3">
          <ProviderLogo slug={other.toLowerCase()} name={ASSET_PAGE[other].short} size={28} />
          <span className="text-lg text-ink group-hover:underline">{other === "XMR" ? "Buy or sell Monero" : "Buy shielded Zcash"}: every route, priced</span>
        </span>
        <span aria-hidden className="text-ink-soft">→</span>
      </Link>

      <MethodNote />
    </article>
  );
}

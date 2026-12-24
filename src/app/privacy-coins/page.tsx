import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isDevOnlyRoute } from "@/lib/removed-benches";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { datedCollectionLd } from "@/lib/hub-dates";
import { SITE } from "@/data/site";
import { PRIVACY_BENCHES, PRIVACY_ROUTES, routeFacts, type PrivacyAsset } from "@/data/privacy-routes";
import { fetchPrivacyHub, THOR_XMR_STEPS, type PrivacyHubData } from "@/lib/privacy-hub";
import {
  ASSET_PAGE,
  bestOf,
  deepestBook,
  largestUnder1Pct,
  mostAvailable,
  offersFor,
  pct,
  quotingRoutes,
  routeName,
  share,
  usd,
} from "@/lib/privacy-view";
import { AccessExplainer, OnChainExplainer } from "@/components/privacy-coins/access-explainer";
import { PrivacyRoutePicker } from "@/components/privacy-route-picker";
import { ProviderLogo } from "@/components/provider-logo";
import { BenchGrid, KpiGrid, MethodNote, RefChips, type KpiItem } from "@/components/privacy-coins/sections";
import { initialCase } from "@/components/privacy-coins/asset-page";

const PATH = "/privacy-coins";
export const revalidate = 300;

/** Title and description come from the data: no route is named by hand. */
function describe(hub: PrivacyHubData | null) {
  const routes = quotingRoutes(hub).size;
  const xmr = bestOf(hub, "XMR", "buy", "1000", "no_account");
  const zec = bestOf(hub, "ZEC", "buy", "1000", "no_account");
  const parts: string[] = [];
  if (xmr) parts.push(`$1,000 of XMR without an account: ${routeName(xmr.route)}, ${pct(xmr.costBps)} all-in.`);
  if (zec) parts.push(`Shielded ZEC: ${routeName(zec.route)}, ${pct(zec.costBps)}.`);
  parts.push(`${routes ? `${routes} routes` : "Every route"}, every fee, $25 to $10,000, live.`);
  let description = parts.join(" ");
  if (description.length > 158) description = `${description.slice(0, 157).replace(/\s+\S*$/, "")}…`;
  return { title: "Privacy coins: buy Monero or shielded Zcash, priced live", description };
}

export async function generateMetadata(): Promise<Metadata> {
  const hub = await fetchPrivacyHub().catch(() => null);
  return pageMetadata({ path: PATH, ...describe(hub) });
}

function AssetCard({ hub, asset }: { hub: PrivacyHubData | null; asset: PrivacyAsset }) {
  const p = ASSET_PAGE[asset];
  const rows = [
    ["Buy, no account", bestOf(hub, asset, "buy", "1000", "no_account")],
    ["Buy, account", bestOf(hub, asset, "buy", "1000", "account")],
    ["Sell, no account", bestOf(hub, asset, "sell", "1000", "no_account")],
    ["Sell, account", bestOf(hub, asset, "sell", "1000", "account")],
  ] as const;
  const liveSet = quotingRoutes(hub, asset);
  const live = liveSet.size;
  const liveNo = [...liveSet].filter((r) => routeFacts(r)?.cohort === "no_account").length;
  return (
    <Link
      href={p.path}
      className="group flex flex-col rounded-3xl border border-ink/10 p-6 transition-colors hover:border-ink/25"
      style={{ background: `linear-gradient(135deg, ${p.accent}1f, transparent 65%)` }}
    >
      <div className="flex items-center gap-3">
        <ProviderLogo slug={asset.toLowerCase()} name={p.short} size={44} />
        <div>
          <h2 className="display text-2xl sm:text-3xl text-ink group-hover:underline">{asset === "XMR" ? "Monero" : "Shielded Zcash"}</h2>
          <p className="text-[13px] text-ink-soft">
            {asset}
            {hub?.refUSD[asset] ? ` · $${hub.refUSD[asset].toFixed(2)}` : ""}
            {live ? ` · ${live} routes live, ${liveNo} without an account` : ""}
          </p>
        </div>
      </div>
      <dl className="mt-5 space-y-2">
        {rows
          .filter(([, r]) => r)
          .map(([label, r]) => (
            <div key={label} className="flex items-center justify-between gap-3 text-[14px]">
              <dt className="text-ink-faint">{label}, $1,000</dt>
              <dd className="flex items-center gap-2 text-ink">
                <ProviderLogo slug={r!.route} name={routeName(r!.route)} size={18} />
                {routeName(r!.route)}
                <span className="tabular-nums text-ink-soft">{pct(r!.costBps)}</span>
              </dd>
            </div>
          ))}
      </dl>
      <p className="mt-auto pt-5 text-[14px] text-ink">
        {asset === "XMR" ? "Every Monero route" : "Every shielded Zcash route"}, KPIs and benches <span aria-hidden>→</span>
      </p>
    </Link>
  );
}

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

export default async function PrivacyCoinsPage({ searchParams }: { searchParams: SearchParams }) {
  if (isDevOnlyRoute(PATH)) notFound();
  const initial = initialCase(await searchParams, "XMR");
  const hub = await fetchPrivacyHub().catch(() => null);
  const { description } = describe(hub);

  const tested = hub?.zecAddresses.filter((z) => z.verdict != null) ?? [];
  const orchardYes = tested.filter((z) => z.verdict);
  const stepsDone = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] === true).length;
  const stepsRead = THOR_XMR_STEPS.some((s) => hub?.thorXmrSteps[s.id] != null);
  const offers = offersFor(hub, "XMR", "buy").reduce((s, r) => s + r.count, 0);
  const live = quotingRoutes(hub).size;
  const best = (a: PrivacyAsset, k: "buy" | "sell") => bestOf(hub, a, k, "1000", "no_account");
  const line = (r: ReturnType<typeof best>) => (r ? `${routeName(r.route)} · ${pct(r.costBps)}` : undefined);
  const headline: Record<string, string | undefined> = {
    "buy-monero": line(best("XMR", "buy")),
    "sell-monero": line(best("XMR", "sell")),
    "buy-zcash-shielded": line(best("ZEC", "buy")),
    "sell-zcash": line(best("ZEC", "sell")),
    "zcash-shielded-address-support": tested.length ? `${orchardYes.length} of ${tested.length} accept Orchard` : undefined,
    "monero-swap-liquidity": offers ? `${offers} live offers to buy` : undefined,
  };
  for (const a of ["XMR", "ZEC"] as const) {
    const s = a === "XMR" ? "monero" : "zcash";
    const d = deepestBook(hub, a);
    const u = mostAvailable(hub, a, "no_account");
    const m = largestUnder1Pct(hub, a, "buy", "no_account", true);
    if (d) headline[`${s}-order-book-depth`] = `${routeName(d.route)} · ${usd(d.usd)}`;
    if (u) headline[`${s}-route-availability`] = `${routeName(u.route)} · ${share(u.share)}`;
    if (m) headline[`${s}-max-trade-size`] = `${routeName(m.route)} · ${m.method === "ladder" ? "≥ " : ""}${usd(m.usd)}`;
  }
  // The bench ranks the absolute gap: its headline is the closest token.
  const closest = (hub?.wrapped ?? []).slice().sort((x, y) => Math.abs(x.gapBps) - Math.abs(y.gapBps))[0];
  if (closest) headline["wrapped-privacy-coin-premium"] = `${closest.token} ${closest.gapBps >= 0 ? "+" : ""}${pct(closest.gapBps)}, now`;

  const kpis: (KpiItem | null)[] = [
    live ? { label: "Routes live", value: String(live), sub: "Monero and Zcash, returned a price in the last 24h", href: "#routes" } : null,
    tested.length ? { label: "Accept an Orchard-only address", value: `${orchardYes.length} of ${tested.length}`, sub: orchardYes.map((z) => routeName(z.route)).join(", ") || "tested hourly", href: "/benchmarks/zcash-shielded-address-support" } : null,
    offers ? { label: "Live XMR swap and P2P offers", value: String(offers), sub: "eigenwallet makers, BasicSwap and RetoSwap", href: "/benchmarks/monero-swap-liquidity" } : null,
    stepsRead ? { label: "Monero on THORChain", value: `${stepsDone} of ${THOR_XMR_STEPS.length} steps`, sub: "vault vote passed 2026-12-18", href: "/privacy-coins/monero#thor-h" } : null,
  ];

  const breadcrumbLd = {
    "@context": "https://schema.org",
    ...buildBreadcrumbJsonLd([
      { name: "Home", item: SITE.url },
      { name: "Privacy coins", item: `${SITE.url}${PATH}` },
    ]),
  };
  const collectionLd = datedCollectionLd({
    path: PATH,
    url: `${SITE.url}${PATH}`,
    name: "Privacy coin benchmarks by OpenChainBench",
    description,
    itemList: {
      "@type": "ItemList",
      name: "Monero and Zcash benchmarks",
      numberOfItems: PRIVACY_BENCHES.length + 2,
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Monero routes", url: `${SITE.url}${ASSET_PAGE.XMR.path}` },
        { "@type": "ListItem", position: 2, name: "Shielded Zcash routes", url: `${SITE.url}${ASSET_PAGE.ZEC.path}` },
        ...PRIVACY_BENCHES.map((b, i) => ({ "@type": "ListItem", position: i + 3, name: b.title, url: `${SITE.url}/benchmarks/${b.slug}` })),
      ],
    },
    dateModified: hub?.asOf ?? null,
  });

  return (
    <article
      className="mx-auto max-w-[1240px] px-4 sm:px-6 py-10 sm:py-14"
      style={{ background: "radial-gradient(1200px 380px at 0% 0%, rgba(242,104,34,0.07), transparent), radial-gradient(900px 320px at 100% 0%, rgba(229,165,10,0.07), transparent)" }}
    >
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }} />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(collectionLd) }} />

      <header className="mb-10">
        <div className="flex items-center gap-2">
          <ProviderLogo slug="xmr" name="Monero" size={26} />
          <ProviderLogo slug="zec" name="Zcash" size={26} />
          <p className="label-mono text-ink-faint ml-1">Privacy coins · {PRIVACY_BENCHES.length} live benchmarks</p>
        </div>
        <h1 className="display mt-3 text-4xl sm:text-6xl leading-[1.02] text-ink max-w-4xl">
          Buy or sell Monero and shielded Zcash. Every route, priced.
        </h1>
        <p className="mt-4 max-w-3xl text-base sm:text-lg text-ink-soft leading-snug">
          {live ? `${live} routes` : "Every route with an API"}, with and without an account, at four amounts, every fee
          included, against one reference price. Atomic swaps, peer-to-peer, instant exchanges, cross-chain protocols and
          order books, read every ten minutes.
        </p>
        <RefChips hub={hub} assets={["XMR", "ZEC"]} />
      </header>

      <section aria-label="Assets" className="mb-12 grid gap-4 md:grid-cols-2">
        <AssetCard hub={hub} asset="XMR" />
        <AssetCard hub={hub} asset="ZEC" />
      </section>

      <KpiGrid items={kpis} />

      <PrivacyRoutePicker initial={initial} cells={hub?.cells ?? {}} facts={PRIVACY_ROUTES} maxSize={hub?.maxSize ?? {}} refUSD={hub?.refUSD ?? {}} />

      <AccessExplainer assets={["XMR", "ZEC"]} live={quotingRoutes(hub)} />

      <BenchGrid headline={headline} title={`The ${PRIVACY_BENCHES.length} benchmarks`} />

      <OnChainExplainer assets={["XMR", "ZEC"]} />

      <MethodNote />
    </article>
  );
}

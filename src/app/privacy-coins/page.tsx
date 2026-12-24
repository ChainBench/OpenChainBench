import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isDevOnlyRoute } from "@/lib/removed-benches";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { datedCollectionLd } from "@/lib/hub-dates";
import { SITE } from "@/data/site";
import { PRIVACY_BENCHES, PRIVACY_ROUTES, routeFacts } from "@/data/privacy-routes";
import { fetchPrivacyHub, THOR_XMR_STEPS, type PrivacyHubData } from "@/lib/privacy-hub";
import { rankCohort } from "@/lib/privacy-best-route";
import { PrivacyRoutePicker } from "@/components/privacy-route-picker";
import { ProviderLogo } from "@/components/provider-logo";
import { OutboundLink } from "@/components/outbound-link";

const PATH = "/privacy-coins";
export const revalidate = 300;

type Cohort = "no_account" | "account";

function bestOf(hub: PrivacyHubData | null, asset: string, kind: string, bucket: string, cohort: Cohort) {
  const rows = hub?.cells[`${asset}|${kind}|${bucket}`]?.filter((r) => r.cohort === cohort) ?? [];
  return rankCohort(rows)[0] ?? null;
}
function medianOf(hub: PrivacyHubData | null, asset: string, kind: string, bucket: string, cohort: Cohort) {
  const v = (hub?.cells[`${asset}|${kind}|${bucket}`] ?? [])
    .filter((r) => r.cohort === cohort && r.costBps != null)
    .map((r) => r.costBps as number)
    .sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
}
const pct = (bps: number | null | undefined) => {
  if (bps == null) return "–";
  const p = bps / 100;
  return `${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
};
const usd = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : `$${Math.round(v)}`);
const name = (s: string) => routeFacts(s)?.name ?? s;

/** Title and description come from the data: no route is named by hand. */
function describe(hub: PrivacyHubData | null) {
  const routes = new Set(Object.values(hub?.cells ?? {}).flat().map((r) => r.route)).size;
  const xmr = bestOf(hub, "XMR", "buy", "1000", "no_account");
  const zec = bestOf(hub, "ZEC", "buy", "1000", "no_account");
  const parts = [`What it costs to buy or sell Monero and shielded Zcash on ${routes || "every measured"} routes, with and without an account, $25 to $10,000, every fee included.`];
  if (xmr) parts.push(`$1,000 of XMR, no account: ${name(xmr.route)}, ${pct(xmr.costBps)}.`);
  if (zec) parts.push(`$1,000 of shielded ZEC: ${name(zec.route)}, ${pct(zec.costBps)}.`);
  return { title: "Buy Monero or shielded Zcash: every route, priced live", description: parts.join(" ").slice(0, 300) };
}

export async function generateMetadata(): Promise<Metadata> {
  const hub = await fetchPrivacyHub().catch(() => null);
  return pageMetadata({ path: PATH, ...describe(hub) });
}

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;
function initialCase(sp: { [key: string]: string | string[] | undefined }) {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k])?.toString();
  const a = one("asset")?.toUpperCase();
  const m = one("amount");
  return {
    asset: (a === "ZEC" ? "ZEC" : "XMR") as "XMR" | "ZEC",
    kind: (one("kind") === "sell" ? "sell" : "buy") as "buy" | "sell",
    amount: (m === "25" || m === "100" || m === "10000" ? m : "1000") as "25" | "100" | "1000" | "10000",
  };
}

function Kpi({ label, value, sub, href, logo }: { label: string; value: string; sub?: string; href?: string; logo?: string }) {
  const body = (
    <>
      <p className="label-mono text-ink-faint">{label}</p>
      <p className="mt-1.5 flex items-center gap-2 text-lg sm:text-xl text-ink">
        {logo && <ProviderLogo slug={logo} name={value} size={22} />}
        <span className="truncate">{value}</span>
      </p>
      {sub && <p className="mt-0.5 text-[12px] text-ink-soft">{sub}</p>}
    </>
  );
  const cls = "block rounded-2xl border border-ink/10 bg-paper p-4 transition-colors hover:border-ink/25";
  return href ? <Link href={href} className={cls}>{body}</Link> : <div className={cls}>{body}</div>;
}

export default async function PrivacyCoinsPage({ searchParams }: { searchParams: SearchParams }) {
  if (isDevOnlyRoute(PATH)) notFound();
  const initial = initialCase(await searchParams);
  const hub = await fetchPrivacyHub().catch(() => null);
  const { description } = describe(hub);

  const all = Object.values(hub?.cells ?? {}).flat();
  const measured = new Set(all.map((r) => r.route));
  const quoting = new Set(all.filter((r) => r.costBps != null).map((r) => r.route));
  const best = {
    xmrBuyNo: bestOf(hub, "XMR", "buy", "1000", "no_account"),
    xmrBuyAcc: bestOf(hub, "XMR", "buy", "1000", "account"),
    xmrSellNo: bestOf(hub, "XMR", "sell", "1000", "no_account"),
    zecBuyNo: bestOf(hub, "ZEC", "buy", "1000", "no_account"),
    zecBuyAcc: bestOf(hub, "ZEC", "buy", "1000", "account"),
    zecSellNo: bestOf(hub, "ZEC", "sell", "1000", "no_account"),
  };
  const xmrMedian = medianOf(hub, "XMR", "buy", "1000", "no_account");
  const tested = hub?.zecAddresses.filter((z) => z.verdict != null) ?? [];
  const orchardYes = tested.filter((z) => z.verdict);
  const stepsDone = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] === true).length;
  const offers = Object.entries(hub?.p2pOffers ?? {}).filter(([k]) => k.endsWith("|XMR|buy")).reduce((a, [, v]) => a + v, 0);
  const deepest = (asset: string) =>
    Object.entries(hub?.depth ?? {})
      .filter(([k]) => k.endsWith(`|${asset}`))
      .sort((a, b) => b[1] - a[1])[0];
  const xmrDeep = deepest("XMR");
  const zecDeep = deepest("ZEC");
  const hxmr = hub?.wrapped.find((w) => w.token === "HXMR");

  // Live headline per bench card, from the same data.
  const headline: Record<string, string> = {
    "buy-monero": best.xmrBuyNo ? `${name(best.xmrBuyNo.route)} · ${pct(best.xmrBuyNo.costBps)}` : "Live",
    "sell-monero": best.xmrSellNo ? `${name(best.xmrSellNo.route)} · ${pct(best.xmrSellNo.costBps)}` : "Live",
    "buy-zcash-shielded": best.zecBuyNo ? `${name(best.zecBuyNo.route)} · ${pct(best.zecBuyNo.costBps)}` : "Live",
    "sell-zcash": best.zecSellNo ? `${name(best.zecSellNo.route)} · ${pct(best.zecSellNo.costBps)}` : "Live",
    "zcash-shielded-address-support": tested.length ? `${orchardYes.length} of ${tested.length} accept Orchard` : "Live",
    "monero-order-book-depth": xmrDeep ? `${name(xmrDeep[0].split("|")[0])} · ${usd(xmrDeep[1])}` : "Live",
    "zcash-order-book-depth": zecDeep ? `${name(zecDeep[0].split("|")[0])} · ${usd(zecDeep[1])}` : "Live",
    "wrapped-privacy-coin-premium": hxmr ? `HXMR ${hxmr.gapBps >= 0 ? "+" : ""}${pct(hxmr.gapBps)}` : "Live",
    "monero-swap-liquidity": offers ? `${offers} live offers to buy` : "Live",
  };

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
      numberOfItems: PRIVACY_BENCHES.length,
      itemListElement: PRIVACY_BENCHES.map((b, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: b.title,
        url: `${SITE.url}/benchmarks/${b.slug}`,
      })),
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
          {measured.size ? `${measured.size} routes` : "Every route with an API"}, with and without an account, at four
          amounts, every fee included, against one reference price. Atomic swaps, peer-to-peer, instant exchanges,
          cross-chain protocols and order books, read every ten minutes.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px]">
          {(["XMR", "ZEC"] as const).map((a) => (
            <span key={a} className="inline-flex items-center gap-2 rounded-full border border-ink/10 bg-paper px-3 py-1.5">
              <ProviderLogo slug={a.toLowerCase()} name={a} size={16} />
              <span className="text-ink-soft">{a} reference</span>
              <span className="tabular-nums text-ink">{hub?.refUSD[a] ? `$${hub.refUSD[a].toFixed(2)}` : "–"}</span>
            </span>
          ))}
          {hub?.asOf && (
            <span className="label-mono text-ink-faint">
              as of <time dateTime={hub.asOf}>{hub.asOf.slice(11, 16)} UTC</time>, trailing 24h
            </span>
          )}
        </div>
      </header>

      {!hub && (
        <p className="mb-10 rounded-2xl border border-ink/10 bg-paper-soft p-4 text-ink-soft">
          No data yet: the harness behind this page has not reported to Prometheus.
        </p>
      )}

      <section aria-label="Key figures" className="mb-12 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Buy $1,000 XMR · no account" value={best.xmrBuyNo ? name(best.xmrBuyNo.route) : "None ranked yet"} logo={best.xmrBuyNo?.route} sub={best.xmrBuyNo ? `${pct(best.xmrBuyNo.costBps)} all-in · median route ${pct(xmrMedian)}` : undefined} href="/benchmarks/buy-monero" />
        <Kpi label="Buy $1,000 XMR · account" value={best.xmrBuyAcc ? name(best.xmrBuyAcc.route) : "None ranked yet"} logo={best.xmrBuyAcc?.route} sub={best.xmrBuyAcc ? `${pct(best.xmrBuyAcc.costBps)} all-in` : undefined} href="/benchmarks/buy-monero" />
        <Kpi label="Buy $1,000 ZEC shielded · no account" value={best.zecBuyNo ? name(best.zecBuyNo.route) : "None ranked yet"} logo={best.zecBuyNo?.route} sub={best.zecBuyNo ? `${pct(best.zecBuyNo.costBps)} to an Orchard address` : undefined} href="/benchmarks/buy-zcash-shielded" />
        <Kpi label="Buy $1,000 ZEC shielded · account" value={best.zecBuyAcc ? name(best.zecBuyAcc.route) : "None ranked yet"} logo={best.zecBuyAcc?.route} sub={best.zecBuyAcc ? `${pct(best.zecBuyAcc.costBps)} all-in` : "Gemini withdraws shielded; its fee is unpublished"} href="/benchmarks/buy-zcash-shielded" />
        <Kpi label="Routes live" value={hub ? `${quoting.size} of ${measured.size}` : "–"} sub="returned a price in the last 24h" />
        <Kpi label="Accept an Orchard-only address" value={tested.length ? `${orchardYes.length} of ${tested.length}` : "–"} sub={orchardYes.map((z) => name(z.route)).join(", ") || "tested hourly"} href="/benchmarks/zcash-shielded-address-support" />
        <Kpi label="Live XMR swap and P2P offers" value={hub ? String(offers) : "–"} sub="eigenwallet makers, BasicSwap and RetoSwap offers" href="/benchmarks/monero-swap-liquidity" />
        <Kpi label="Monero on THORChain" value={`${stepsDone} of ${THOR_XMR_STEPS.length} steps`} sub="vault vote passed 2026-12-18" />
      </section>

      <PrivacyRoutePicker initial={initial} cells={hub?.cells ?? {}} facts={PRIVACY_ROUTES} maxSize={hub?.maxSize ?? {}} refUSD={hub?.refUSD ?? {}} />

      <section aria-labelledby="benches-h" className="mb-14">
        <h2 id="benches-h" className="display text-2xl sm:text-3xl text-ink mb-4">The {PRIVACY_BENCHES.length} benchmarks</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PRIVACY_BENCHES.map((b) => (
            <Link key={b.slug} href={`/benchmarks/${b.slug}`} className="group rounded-2xl border border-ink/10 bg-paper p-4 transition-colors hover:border-ink/25">
              <div className="flex items-center justify-between">
                <span className="label-mono text-ink-faint">Bench {b.number}</span>
                <ProviderLogo slug={b.asset.toLowerCase()} name={b.asset} size={18} />
              </div>
              <p className="mt-2 text-lg text-ink group-hover:underline">{b.title}</p>
              <p className="text-[13px] text-ink-soft">{b.question}</p>
              <p className="mt-3 text-[13px] text-ink tabular-nums">{headline[b.slug]}</p>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="zec-h" className="mb-14">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-2">
          <h2 id="zec-h" className="display text-2xl sm:text-3xl text-ink">Which routes pay a shielded Zcash address</h2>
          <Link href="/benchmarks/zcash-shielded-address-support" className="text-[13px] text-ink-soft hover:text-ink underline underline-offset-4">Bench 324 →</Link>
        </div>
        <p className="text-ink-soft text-[15px] max-w-3xl mb-4">
          Four addresses, every hour. The transparent one is the control: a shielded refusal counts only when it passes.
          A unified address with a transparent receiver inside proves nothing, which is why the Orchard-only one is the
          test. Accepting is not proof of a shielded delivery.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(hub?.zecAddresses ?? []).map((z) => (
            <Link key={z.route} href={`/products/${z.route}`} className="rounded-2xl border border-ink/10 bg-paper p-4 hover:border-ink/25">
              <p className="flex items-center gap-2 text-ink">
                <ProviderLogo slug={z.route} name={name(z.route)} size={22} /> {name(z.route)}
                <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ${z.verdict ? "bg-good/15 text-good" : z.verdict === false ? "bg-bad/10 text-bad" : "bg-ink/5 text-ink-faint"}`}>
                  {z.verdict ? "Pays Orchard" : z.verdict === false ? "Refuses Orchard" : "Not tested"}
                </span>
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                {([["Transparent t1", z.transparent], ["Orchard only", z.orchardOnly], ["Unified + transparent", z.uaWithTransparent], ["Sapling only", z.saplingOnly]] as const).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="text-ink-faint">{k}</dt>
                    <dd className={v ? "text-good" : v === false ? "text-ink-soft" : "text-ink-faint"}>{v == null ? "–" : v ? "Accepted" : "Refused"}</dd>
                  </div>
                ))}
              </dl>
            </Link>
          ))}
        </div>
      </section>

      <section aria-labelledby="vis-h" className="mb-14">
        <h2 id="vis-h" className="display text-2xl sm:text-3xl text-ink mb-2">What stays visible on a Zcash route</h2>
        <p className="text-ink-soft text-[15px] max-w-3xl mb-4">From each route&apos;s own code or documentation, dated. &ldquo;Unverified&rdquo; means no source we could read states it.</p>
        <div className="overflow-x-auto rounded-2xl border border-ink/10">
          <table className="w-full min-w-[720px] text-[14px]">
            <thead className="bg-paper-soft text-left text-[12px] text-ink-faint">
              <tr>
                <th className="px-4 py-2.5 font-medium">Route</th>
                <th className="px-3 py-2.5 font-medium">Amount public on chain</th>
                <th className="px-3 py-2.5 font-medium">Refund transparent</th>
                <th className="px-3 py-2.5 font-medium">Sale deposit transparent</th>
                <th className="px-3 py-2.5 font-medium">Source</th>
              </tr>
            </thead>
            <tbody>
              {PRIVACY_ROUTES.filter(
                (r) =>
                  r.visibility &&
                  r.assets.includes("ZEC") &&
                  // A row with nothing verified says nothing: left out.
                  [r.visibility.amountPublic, r.visibility.refundTransparent, r.visibility.saleDepositTransparent].some((x) => x !== "unverified"),
              ).map((r) => {
                const v = r.visibility!;
                const cell = (x: "yes" | "no" | "unverified") => (
                  <span className={x === "no" ? "text-good" : x === "yes" ? "text-ink-soft" : "text-ink-faint"}>{x === "yes" ? "Yes" : x === "no" ? "No" : "Unverified"}</span>
                );
                return (
                  <tr key={r.slug} className="border-t border-ink/5 align-top">
                    <td className="px-4 py-2.5">
                      <Link href={`/products/${r.slug}`} className="flex items-center gap-2 text-ink hover:underline">
                        <ProviderLogo slug={r.slug} name={r.name} size={20} /> {r.name}
                      </Link>
                      <p className="mt-0.5 text-[12px] text-ink-faint max-w-xs">{v.note}</p>
                    </td>
                    <td className="px-3 py-2.5">{cell(v.amountPublic)}</td>
                    <td className="px-3 py-2.5">{cell(v.refundTransparent)}</td>
                    <td className="px-3 py-2.5">{cell(v.saleDepositTransparent)}</td>
                    <td className="px-3 py-2.5 text-[12px]">
                      <OutboundLink href={r.source} rel="nofollow" target="_blank" className="text-ink-faint underline">{r.readOn}</OutboundLink>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-6 grid gap-8 lg:grid-cols-2">
        <div aria-labelledby="thor-h">
          <h2 id="thor-h" className="display text-2xl text-ink mb-2">Monero on THORChain</h2>
          <p className="text-ink-soft text-[14px] mb-3">Vault voted on 2026-12-18. No pool and no price until every step is done; read from THORChain each cycle.</p>
          <div className="mb-3 h-2 rounded-full bg-ink/5 overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${(stepsDone / THOR_XMR_STEPS.length) * 100}%`, background: "#f26822" }} />
          </div>
          <ol className="space-y-1.5">
            {THOR_XMR_STEPS.map((s, i) => {
              const v = hub?.thorXmrSteps[s.id];
              return (
                <li key={s.id} className="flex items-center justify-between rounded-xl border border-ink/10 px-3 py-2 text-[14px]">
                  <span className="text-ink-soft">{i + 1}. {s.label}</span>
                  <span className={v ? "text-good" : "text-ink-faint"}>{v == null ? "Not read" : v ? "Done" : "Not yet"}</span>
                </li>
              );
            })}
          </ol>
        </div>
        <div aria-labelledby="wrap-h">
          <div className="flex items-end justify-between mb-2">
            <h2 id="wrap-h" className="display text-2xl text-ink">Wrapped tokens, never a route</h2>
            <Link href="/benchmarks/wrapped-privacy-coin-premium" className="text-[13px] text-ink-soft hover:text-ink underline underline-offset-4">Bench 327 →</Link>
          </div>
          <p className="text-ink-soft text-[14px] mb-3">A claim on an issuer, not the coin. Premium or discount to the native reference, now:</p>
          <ul className="space-y-1.5">
            {(hub?.wrapped ?? []).map((w) => (
              <li key={w.token}>
                <Link href={`/products/${w.token.toLowerCase()}`} className="flex items-center justify-between rounded-xl border border-ink/10 px-3 py-2 text-[14px] hover:border-ink/25">
                  <span className="flex items-center gap-2 text-ink-soft">
                    <ProviderLogo slug={w.token.toLowerCase()} name={w.token} size={18} /> {w.token}
                    <span className="text-ink-faint">on Hyperliquid, vs native {w.asset}</span>
                  </span>
                  <span className={`tabular-nums ${Math.abs(w.gapBps) > 100 ? "text-bad" : "text-ink"}`}>{w.gapBps >= 0 ? "+" : ""}{pct(w.gapBps)}</span>
                </Link>
              </li>
            ))}
            {(hub?.wrapped.length ?? 0) === 0 && <li className="text-ink-faint text-[14px]">Not read yet.</li>}
          </ul>
        </div>
      </section>

      <p className="mt-10 text-[13px] text-ink-faint">
        Read-only: no order, swap or deposit address was created to produce these numbers.{" "}
        <OutboundLink href="https://github.com/ChainBench/OpenChainBench/blob/main/docs/methodology/privacy-routes.md" className="underline">
          Methodology and every route studied
        </OutboundLink>
        .
      </p>
    </article>
  );
}

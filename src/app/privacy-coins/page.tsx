import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { isDevOnlyRoute } from "@/lib/removed-benches";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd } from "@/lib/jsonld";
import { datedCollectionLd } from "@/lib/hub-dates";
import { SITE } from "@/data/site";
import { CLOSED_ROUTES, PRIVACY_ROUTES, routeFacts } from "@/data/privacy-routes";
import { fetchPrivacyHub, THOR_XMR_STEPS, type PrivacyHubData } from "@/lib/privacy-hub";
import { rankCohort } from "@/lib/privacy-best-route";
import { PrivacyRoutePicker } from "@/components/privacy-route-picker";
import { OutboundLink } from "@/components/outbound-link";

const PATH = "/privacy-coins";
export const revalidate = 300;

function bestOf(hub: PrivacyHubData | null, asset: string, kind: string, bucket: string, cohort: "no_account" | "account") {
  const rows = hub?.cells[`${asset}|${kind}|${bucket}`]?.filter((r) => r.cohort === cohort) ?? [];
  return rankCohort(rows)[0] ?? null;
}

function pct(bps: number | null | undefined): string {
  if (bps == null) return "–";
  const p = bps / 100;
  return `${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
}

/** Title and description come from the data: no route is named by hand. */
function describe(hub: PrivacyHubData | null): { title: string; description: string } {
  const routes = new Set(Object.values(hub?.cells ?? {}).flat().map((r) => r.route)).size;
  const xmr = bestOf(hub, "XMR", "buy", "1000", "no_account");
  const zec = bestOf(hub, "ZEC", "buy", "1000", "no_account");
  const name = (s: string) => routeFacts(s)?.name ?? s;
  const title = "Buy Monero or shielded Zcash: cheapest route, live";
  const parts = [
    `What it costs to buy or sell XMR and ZEC on ${routes || "every measured"} routes, with and without an account, at $25 to $10,000, every fee included.`,
  ];
  if (xmr) parts.push(`$1,000 of XMR without an account: ${name(xmr.route)}, ${pct(xmr.costBps)}.`);
  if (zec) parts.push(`$1,000 of ZEC to a shielded address: ${name(zec.route)}, ${pct(zec.costBps)}.`);
  return { title, description: parts.join(" ").slice(0, 300) };
}

export async function generateMetadata(): Promise<Metadata> {
  const hub = await fetchPrivacyHub().catch(() => null);
  const { title, description } = describe(hub);
  return pageMetadata({ path: PATH, title, description });
}

function Yes({ v }: { v: boolean | null }) {
  if (v == null) return <span className="text-ink-faint">Not tested</span>;
  return v ? <span className="text-good">Accepted</span> : <span className="text-ink-soft">Refused</span>;
}

function Tri({ v }: { v: "yes" | "no" | "unverified" }) {
  return <span className={v === "unverified" ? "text-ink-faint" : "text-ink-soft"}>{v === "yes" ? "Yes" : v === "no" ? "No" : "Unverified"}</span>;
}

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

function initialCase(sp: { [key: string]: string | string[] | undefined }) {
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]?.[0] : sp[k])?.toString();
  const a = one("asset")?.toUpperCase();
  const k = one("kind");
  const m = one("amount");
  return {
    asset: a === "ZEC" ? ("ZEC" as const) : ("XMR" as const),
    kind: k === "sell" ? ("sell" as const) : ("buy" as const),
    amount: (m === "25" || m === "100" || m === "10000" ? m : "1000") as "25" | "100" | "1000" | "10000",
  };
}

export default async function PrivacyCoinsPage({ searchParams }: { searchParams: SearchParams }) {
  if (isDevOnlyRoute(PATH)) notFound();
  const initial = initialCase(await searchParams);
  const hub = await fetchPrivacyHub().catch(() => null);
  const { description } = describe(hub);
  const name = (s: string) => routeFacts(s)?.name ?? s;

  const allRows = Object.values(hub?.cells ?? {}).flat();
  const measured = new Set(allRows.map((r) => r.route));
  const quoting = new Set(allRows.filter((r) => r.costBps != null).map((r) => r.route));
  const xmrNo = bestOf(hub, "XMR", "buy", "1000", "no_account");
  const xmrAcc = bestOf(hub, "XMR", "buy", "1000", "account");
  const zecNo = bestOf(hub, "ZEC", "buy", "1000", "no_account");
  const zecAcc = bestOf(hub, "ZEC", "buy", "1000", "account");
  const tested = hub?.zecAddresses.filter((z) => z.verdict != null) ?? [];
  const orchardYes = tested.filter((z) => z.verdict);
  const stepsDone = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] === true).length;
  const stepsKnown = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] != null).length;

  const kpis: { label: string; value: string }[] = [
    { label: "Routes measured", value: hub ? `${measured.size} (${quoting.size} returned a price in 24h)` : "–" },
    { label: "Buy $1,000 of XMR, no account", value: xmrNo ? `${name(xmrNo.route)}, ${pct(xmrNo.costBps)}` : "No route meets every condition" },
    { label: "Buy $1,000 of XMR, with an account", value: xmrAcc ? `${name(xmrAcc.route)}, ${pct(xmrAcc.costBps)}` : "No route meets every condition" },
    { label: "Buy $1,000 of ZEC to a shielded address, no account", value: zecNo ? `${name(zecNo.route)}, ${pct(zecNo.costBps)}` : "No route meets every condition" },
    { label: "Buy $1,000 of ZEC to a shielded address, with an account", value: zecAcc ? `${name(zecAcc.route)}, ${pct(zecAcc.costBps)}` : "No route meets every condition" },
    { label: "Routes accepting an Orchard-only ZEC address", value: tested.length ? `${orchardYes.length} of ${tested.length} tested (${orchardYes.map((z) => name(z.route)).join(", ") || "none"})` : "Not tested yet" },
    { label: "Monero on THORChain", value: stepsKnown ? `${stepsDone} of ${THOR_XMR_STEPS.length} opening steps done` : "Not read yet" },
  ];

  const breadcrumbLd = {
    "@context": "https://schema.org",
    ...buildBreadcrumbJsonLd([
      { name: "Home", item: SITE.url },
      { name: "Privacy coins", item: `${SITE.url}${PATH}` },
    ]),
  };
  const itemList = {
    "@type": "ItemList",
    name: "Routes to buy or sell Monero and shielded Zcash measured by OpenChainBench",
    numberOfItems: PRIVACY_ROUTES.length,
    itemListElement: PRIVACY_ROUTES.map((r, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: r.name,
      url: `${SITE.url}/products/${r.slug}`,
    })),
  };
  const collectionLd = datedCollectionLd({
    path: PATH,
    url: `${SITE.url}${PATH}`,
    name: "Privacy coin routes by OpenChainBench",
    description,
    itemList,
    dateModified: hub?.asOf ?? null,
  });

  return (
    <article className="mx-auto max-w-[1200px] px-4 sm:px-6 py-12 sm:py-16">
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }} />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(collectionLd) }} />

      <header className="mb-8">
        <p className="label-mono text-ink-faint mb-2">Privacy coins</p>
        <h1 className="display text-4xl sm:text-5xl text-ink">Buy or sell Monero and shielded Zcash: every route, priced.</h1>
        <p className="mt-4 max-w-3xl text-base sm:text-lg text-ink-soft leading-snug">
          The cost of each route to buy or sell XMR, and ZEC delivered to a shielded address, at four amounts, with
          every fee included and one reference price. Routes without an account and routes with one are ranked apart.
          Read-only quotes and order books, refreshed every ten minutes.
        </p>
        <div className="mt-4 flex flex-wrap gap-2 text-[12px]">
          <Link href="/benchmarks/monero-routes" className="rounded-full border border-rule px-3 py-1 hover:bg-paper-soft">
            Bench 320 · monero-routes
          </Link>
          <Link href="/benchmarks/zcash-shielded-routes" className="rounded-full border border-rule px-3 py-1 hover:bg-paper-soft">
            Bench 321 · zcash-shielded-routes
          </Link>
          <OutboundLink
            href="https://github.com/ChainBench/OpenChainBench/blob/main/docs/methodology/privacy-routes.md"
            className="rounded-full border border-rule px-3 py-1 hover:bg-paper-soft"
          >
            Every route studied, and why some are left out
          </OutboundLink>
        </div>
        {hub?.asOf && (
          <p className="mt-3 label-mono text-ink-faint">
            As of <time dateTime={hub.asOf}>{hub.asOf.slice(0, 16).replace("T", " ")} UTC</time>, trailing 24h.
          </p>
        )}
      </header>

      {!hub && (
        <p className="mb-10 rounded-xl border border-rule bg-paper-soft p-4 text-ink-soft">
          No data yet: the harness behind this page has not reported to Prometheus. The route list, the facts and the
          closed routes below are still current.
        </p>
      )}

      <section aria-labelledby="kpi-h" className="mb-12">
        <h2 id="kpi-h" className="sr-only">Key figures</h2>
        <dl className="divide-y divide-rule rounded-xl border border-rule">
          {kpis.map((k) => (
            <div key={k.label} className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 px-4 py-3">
              <dt className="text-ink-soft text-[14px]">{k.label}</dt>
              <dd className="text-ink text-[15px] sm:text-right">{k.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <PrivacyRoutePicker initial={initial} cells={hub?.cells ?? {}} facts={PRIVACY_ROUTES} maxSize={hub?.maxSize ?? {}} />

      <section aria-labelledby="zec-h" className="mb-12">
        <h2 id="zec-h" className="display text-2xl sm:text-3xl text-ink mb-2">Which routes pay a shielded Zcash address</h2>
        <p className="text-ink-soft text-[15px] max-w-3xl mb-4">
          Each route is asked whether it would pay four kinds of address. The transparent one is the control: a
          shielded refusal counts only when it is accepted. A unified address with a transparent receiver inside proves
          nothing about shielded delivery, which is why the Orchard-only address is the test. Accepting an address is
          not proof that a payment was made shielded.
        </p>
        <div className="overflow-x-auto rounded-xl border border-rule">
          <table className="w-full min-w-[640px] text-[14px]">
            <thead className="bg-paper-soft text-left text-ink-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Route</th>
                <th className="px-3 py-2 font-medium">Transparent t1</th>
                <th className="px-3 py-2 font-medium">Orchard only</th>
                <th className="px-3 py-2 font-medium">Unified, with transparent</th>
                <th className="px-3 py-2 font-medium">Sapling only</th>
              </tr>
            </thead>
            <tbody>
              {(hub?.zecAddresses ?? []).map((z) => (
                <tr key={z.route} className="border-t border-rule">
                  <td className="px-3 py-2 text-ink">{name(z.route)}</td>
                  <td className="px-3 py-2"><Yes v={z.transparent} /></td>
                  <td className="px-3 py-2"><Yes v={z.orchardOnly} /></td>
                  <td className="px-3 py-2"><Yes v={z.uaWithTransparent} /></td>
                  <td className="px-3 py-2"><Yes v={z.saplingOnly} /></td>
                </tr>
              ))}
              {(hub?.zecAddresses.length ?? 0) === 0 && (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-ink-faint">Not tested yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="vis-h" className="mb-12">
        <h2 id="vis-h" className="display text-2xl sm:text-3xl text-ink mb-2">What stays visible on a ZEC route</h2>
        <p className="text-ink-soft text-[15px] max-w-3xl mb-4">
          Factual columns, read on the date shown, from the route&apos;s own code or documentation. &ldquo;Unverified&rdquo;
          means no source we could read states it.
        </p>
        <div className="overflow-x-auto rounded-xl border border-rule">
          <table className="w-full min-w-[760px] text-[14px]">
            <thead className="bg-paper-soft text-left text-ink-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Route</th>
                <th className="px-3 py-2 font-medium">Amount readable on chain</th>
                <th className="px-3 py-2 font-medium">Refund address transparent</th>
                <th className="px-3 py-2 font-medium">Sale deposit transparent</th>
                <th className="px-3 py-2 font-medium">Note</th>
              </tr>
            </thead>
            <tbody>
              {PRIVACY_ROUTES.filter((r) => r.visibility).map((r) => (
                <tr key={r.slug} className="border-t border-rule align-top">
                  <td className="px-3 py-2 text-ink">{r.name}</td>
                  <td className="px-3 py-2"><Tri v={r.visibility!.amountPublic} /></td>
                  <td className="px-3 py-2"><Tri v={r.visibility!.refundTransparent} /></td>
                  <td className="px-3 py-2"><Tri v={r.visibility!.saleDepositTransparent} /></td>
                  <td className="px-3 py-2 text-ink-soft text-[13px]">
                    {r.visibility!.note}{" "}
                    <OutboundLink href={r.source} rel="nofollow" target="_blank" className="underline text-ink-faint">
                      source, {r.readOn}
                    </OutboundLink>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="thor-h" className="mb-12">
        <h2 id="thor-h" className="display text-2xl sm:text-3xl text-ink mb-2">Monero on THORChain</h2>
        <p className="text-ink-soft text-[15px] max-w-3xl mb-4">
          THORChain voted to add a Monero vault on 2026-12-18. Until every step below is done there is no pool and no
          price, only this status, read from THORChain&apos;s own endpoints each cycle.
        </p>
        <ol className="divide-y divide-rule rounded-xl border border-rule">
          {THOR_XMR_STEPS.map((s, i) => {
            const v = hub?.thorXmrSteps[s.id];
            return (
              <li key={s.id} className="flex items-baseline justify-between px-4 py-2.5 text-[14px]">
                <span className="text-ink-soft">{i + 1}. {s.label}</span>
                <span className={v ? "text-good" : "text-ink-faint"}>{v == null ? "Not read" : v ? "Done" : "Not yet"}</span>
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="wrap-h" className="mb-12">
        <h2 id="wrap-h" className="display text-2xl sm:text-3xl text-ink mb-2">Wrapped tokens, never a route</h2>
        <p className="text-ink-soft text-[15px] max-w-3xl mb-4">
          A wrapped token is a claim on its issuer, not the privacy asset, so it is never ranked here. Its premium or
          discount to the native asset&apos;s reference price, now:
        </p>
        <ul className="divide-y divide-rule rounded-xl border border-rule">
          {(hub?.wrapped ?? []).map((w) => (
            <li key={w.token} className="flex items-baseline justify-between px-4 py-2.5 text-[14px]">
              <span className="text-ink-soft">{w.token} on {w.venue === "hyperliquid" ? "Hyperliquid" : w.venue}, against native {w.asset}</span>
              <span className="tabular-nums text-ink">{w.gapBps >= 0 ? "+" : ""}{pct(w.gapBps)}</span>
            </li>
          ))}
          {(hub?.wrapped.length ?? 0) === 0 && <li className="px-4 py-3 text-ink-faint text-[14px]">Not read yet.</li>}
        </ul>
      </section>

      <section aria-labelledby="closed-h" className="mb-4">
        <h2 id="closed-h" className="display text-2xl sm:text-3xl text-ink mb-2">Routes not on the benches, and why</h2>
        <div className="overflow-x-auto rounded-xl border border-rule">
          <table className="w-full min-w-[640px] text-[14px]">
            <thead className="bg-paper-soft text-left text-ink-faint">
              <tr>
                <th className="px-3 py-2 font-medium">Route</th>
                <th className="px-3 py-2 font-medium">Assets</th>
                <th className="px-3 py-2 font-medium">Reason</th>
                <th className="px-3 py-2 font-medium">Checked</th>
              </tr>
            </thead>
            <tbody>
              {CLOSED_ROUTES.map((r) => (
                <tr key={r.name} className="border-t border-rule align-top">
                  <td className="px-3 py-2 text-ink">{r.name}</td>
                  <td className="px-3 py-2 text-ink-soft">{r.assets}</td>
                  <td className="px-3 py-2 text-ink-soft">{r.reason}</td>
                  <td className="px-3 py-2 text-ink-faint tabular-nums">{r.date}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </article>
  );
}

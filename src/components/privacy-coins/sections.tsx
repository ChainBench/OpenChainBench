/**
 * Server-rendered blocks of /privacy-coins and its asset pages. Each block
 * renders nothing when it has nothing measured to show: no "none yet", no
 * placeholder row.
 */

import Link from "next/link";
import { PRIVACY_BENCHES, PRIVACY_ROUTES, type PrivacyAsset, type PrivacyBench } from "@/data/privacy-routes";
import { THOR_XMR_STEPS, type PrivacyHubData } from "@/lib/privacy-hub";
import { pct, routeName } from "@/lib/privacy-view";
import { ProviderLogo } from "@/components/provider-logo";
import { OutboundLink } from "@/components/outbound-link";

export function Kpi({ label, value, sub, href, logo, className = "" }: { label: string; value: string; sub?: string; href: string; logo?: string; className?: string }) {
  return (
    <Link href={href} className={`${className || "block"} group rounded-2xl border border-ink/10 bg-paper p-4 transition-colors hover:border-ink/25`}>
      <p className="label-mono text-ink-faint">{label}</p>
      <p className="mt-1.5 flex items-center gap-2 text-lg sm:text-xl text-ink">
        {logo && <ProviderLogo slug={logo} name={value} size={22} />}
        <span className="truncate group-hover:underline">{value}</span>
      </p>
      {sub && <p className="mt-0.5 text-[12px] text-ink-soft">{sub}</p>}
    </Link>
  );
}

export type KpiItem = { label: string; value: string; sub?: string; href: string; logo?: string };

/** Only the KPIs that have a measured value are passed in. */
export function KpiGrid({ items }: { items: (KpiItem | null)[] }) {
  const shown = items.filter((x): x is KpiItem => x != null);
  if (shown.length === 0) return null;
  return (
    <section aria-label="Key figures" className="mb-12 grid grid-cols-2 lg:grid-cols-4 gap-3">
      {/* Phones get the first six, so the route table stays in reach; the
          rest are one tap away on the benches below. */}
      {shown.map((k, i) => (
        <Kpi key={k.label} {...k} className={i >= 6 ? "hidden sm:block" : ""} />
      ))}
    </section>
  );
}

const GROUP_LABEL: Record<PrivacyBench["group"], string> = {
  cost: "Cost",
  reliability: "Uptime",
  speed: "Speed",
  liquidity: "Liquidity",
  shielded: "Shielded delivery",
  wrapped: "Wrapped tokens",
};

export function BenchGrid({ asset, headline, title }: { asset?: PrivacyAsset; headline: Record<string, string | undefined>; title: string }) {
  const benches = PRIVACY_BENCHES.filter((b) => !asset || b.assets.includes(asset));
  return (
    <section aria-labelledby="benches-h" className="mb-14">
      <h2 id="benches-h" className="display text-2xl sm:text-3xl text-ink mb-4">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {benches.map((b) => (
          <Link key={b.slug} href={`/benchmarks/${b.slug}`} className="group flex flex-col rounded-2xl border border-ink/10 bg-paper p-4 transition-colors hover:border-ink/25">
            <div className="flex items-center justify-between">
              <span className="label-mono text-ink-faint">Bench {b.number} · {GROUP_LABEL[b.group]}</span>
              <span className="flex gap-1">
                {b.assets.map((a) => (
                  <ProviderLogo key={a} slug={a.toLowerCase()} name={a} size={18} />
                ))}
              </span>
            </div>
            <p className="mt-2 text-lg text-ink group-hover:underline">{b.title}</p>
            <p className="text-[13px] text-ink-soft">{b.question}</p>
            {headline[b.slug] && <p className="mt-auto pt-3 text-[13px] text-ink tabular-nums">{headline[b.slug]}</p>}
          </Link>
        ))}
      </div>
    </section>
  );
}

export function OrchardCards({ hub }: { hub: PrivacyHubData | null }) {
  const tested = (hub?.zecAddresses ?? []).filter((z) => z.verdict != null);
  if (tested.length === 0) return null;
  return (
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
        {tested.map((z) => (
          <Link key={z.route} href={`/products/${z.route}`} className="rounded-2xl border border-ink/10 bg-paper p-4 hover:border-ink/25">
            <p className="flex items-center gap-2 text-ink">
              <ProviderLogo slug={z.route} name={routeName(z.route)} size={22} /> {routeName(z.route)}
              <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] ${z.verdict ? "bg-good/15 text-good" : "bg-bad/10 text-bad"}`}>
                {z.verdict ? "Pays Orchard" : "Refuses Orchard"}
              </span>
            </p>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
              {([["Transparent t1", z.transparent], ["Orchard only", z.orchardOnly], ["Unified + transparent", z.uaWithTransparent], ["Sapling only", z.saplingOnly]] as const)
                .filter(([, v]) => v != null)
                .map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <dt className="text-ink-faint">{k}</dt>
                    <dd className={v ? "text-good" : "text-ink-soft"}>{v ? "Accepted" : "Refused"}</dd>
                  </div>
                ))}
            </dl>
          </Link>
        ))}
      </div>
    </section>
  );
}

export function VisibilityTable() {
  const rows = PRIVACY_ROUTES.filter(
    (r) =>
      r.visibility &&
      r.assets.includes("ZEC") &&
      [r.visibility.amountPublic, r.visibility.refundTransparent, r.visibility.saleDepositTransparent].some((x) => x !== "unverified"),
  );
  if (rows.length === 0) return null;
  const cell = (x: "yes" | "no" | "unverified") => (
    <span className={x === "no" ? "text-good" : x === "yes" ? "text-ink-soft" : "text-ink-faint"}>{x === "yes" ? "Yes" : x === "no" ? "No" : "Unverified"}</span>
  );
  return (
    <section aria-labelledby="vis-h" className="mb-14">
      <h2 id="vis-h" className="display text-2xl sm:text-3xl text-ink mb-2">What stays visible on a Zcash route</h2>
      <p className="text-ink-soft text-[15px] max-w-3xl mb-4">From each route&apos;s own code or documentation, dated. &ldquo;Unverified&rdquo; means no source we could read states it.</p>
      <ul className="md:hidden space-y-2">
        {rows.map((r) => {
          const v = r.visibility!;
          return (
            <li key={r.slug} className="rounded-xl border border-ink/10 p-3">
              <Link href={`/products/${r.slug}`} className="flex items-center gap-2 text-ink">
                <ProviderLogo slug={r.slug} name={r.name} size={20} /> {r.name}
              </Link>
              <dl className="mt-2 space-y-1 text-[13px]">
                {([["Amount public on chain", v.amountPublic], ["Refund transparent", v.refundTransparent], ["Sale deposit transparent", v.saleDepositTransparent]] as const).map(([k, x]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-ink-faint">{k}</dt>
                    <dd>{cell(x)}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-1.5 text-[12px] text-ink-faint">{v.note}</p>
            </li>
          );
        })}
      </ul>
      <div className="hidden md:block overflow-x-auto rounded-2xl border border-ink/10">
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
            {rows.map((r) => {
              const v = r.visibility!;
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
  );
}

export function ThorSteps({ hub }: { hub: PrivacyHubData | null }) {
  const read = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] != null);
  if (read.length === 0) return null;
  const done = THOR_XMR_STEPS.filter((s) => hub?.thorXmrSteps[s.id] === true).length;
  return (
    <div aria-labelledby="thor-h">
      <h2 id="thor-h" className="display text-2xl text-ink mb-2">Monero on THORChain</h2>
      <p className="text-ink-soft text-[14px] mb-3">
        {done} of {THOR_XMR_STEPS.length} steps done. The vault vote passed on 2026-12-18; THORChain joins the Monero
        benches when the pool opens. Read from THORChain every cycle.
      </p>
      <div className="mb-3 h-2 rounded-full bg-ink/5 overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${(done / THOR_XMR_STEPS.length) * 100}%`, background: "#f26822" }} />
      </div>
      <ol className="space-y-1.5">
        {THOR_XMR_STEPS.map((s, i) => {
          const v = hub?.thorXmrSteps[s.id];
          return (
            <li key={s.id} className="flex items-center justify-between rounded-xl border border-ink/10 px-3 py-2 text-[14px]">
              <span className="text-ink-soft">{i + 1}. {s.label}</span>
              <span className={v ? "text-good" : "text-ink-faint"}>{v ? "Done" : "Pending"}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function WrappedList({ hub, asset }: { hub: PrivacyHubData | null; asset?: PrivacyAsset }) {
  const rows = (hub?.wrapped ?? []).filter((w) => !asset || w.asset === asset);
  if (rows.length === 0) return null;
  return (
    <div aria-labelledby="wrap-h">
      <div className="flex items-end justify-between mb-2">
        <h2 id="wrap-h" className="display text-2xl text-ink">Wrapped tokens, never a route</h2>
        <Link href="/benchmarks/wrapped-privacy-coin-premium" className="text-[13px] text-ink-soft hover:text-ink underline underline-offset-4">Bench 327 →</Link>
      </div>
      <p className="text-ink-soft text-[14px] mb-3">A claim on an issuer, not the coin. Premium or discount to the native reference, now:</p>
      <ul className="space-y-1.5">
        {rows.map((w) => (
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
      </ul>
    </div>
  );
}

export function SwapVenues({ rows }: { rows: { route: string; buy: number | null; sell: number | null }[] }) {
  if (rows.length === 0) return null;
  return (
    <div aria-labelledby="venues-h">
      <div className="flex items-end justify-between mb-2">
        <h2 id="venues-h" className="display text-2xl text-ink">Atomic swap and P2P offers</h2>
        <Link href="/benchmarks/monero-swap-liquidity" className="text-[13px] text-ink-soft hover:text-ink underline underline-offset-4">Bench 328 →</Link>
      </div>
      <p className="text-ink-soft text-[14px] mb-3">Live offers on the no-account venues, now (eigenwallet: makers). A posted offer still has to be accepted by its maker.</p>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.route}>
            <Link href={`/products/${r.route}`} className="flex items-center justify-between rounded-xl border border-ink/10 px-3 py-2 text-[14px] hover:border-ink/25">
              <span className="flex items-center gap-2 text-ink">
                <ProviderLogo slug={r.route} name={routeName(r.route)} size={18} /> {routeName(r.route)}
              </span>
              <span className="flex gap-4 tabular-nums text-ink-soft">
                {r.buy != null && <span>{r.buy} to buy</span>}
                {r.sell != null && <span>{r.sell} to sell</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Faq({ items }: { items: { q: string; a: string }[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="faq-h" className="mb-14">
      <h2 id="faq-h" className="display text-2xl sm:text-3xl text-ink mb-4">Questions</h2>
      <div className="divide-y divide-ink/10 rounded-2xl border border-ink/10">
        {items.map((f) => (
          <details key={f.q} className="group p-4" open>
            <summary className="cursor-pointer list-none text-ink text-[16px]">{f.q}</summary>
            <p className="mt-2 text-[14px] text-ink-soft leading-relaxed max-w-3xl">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function RefChips({ hub, assets }: { hub: PrivacyHubData | null; assets: PrivacyAsset[] }) {
  return (
    <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px]">
      {assets
        .filter((a) => hub?.refUSD[a])
        .map((a) => (
          <span key={a} className="inline-flex items-center gap-2 rounded-full border border-ink/10 bg-paper px-3 py-1.5">
            <ProviderLogo slug={a.toLowerCase()} name={a} size={16} />
            <span className="text-ink-soft">{a} reference</span>
            <span className="tabular-nums text-ink">${hub!.refUSD[a].toFixed(2)}</span>
          </span>
        ))}
      {hub?.asOf && (
        <span className="label-mono text-ink-faint">
          as of <time dateTime={hub.asOf}>{hub.asOf.slice(0, 10)} {hub.asOf.slice(11, 16)} UTC</time>, trailing 24h
        </span>
      )}
    </div>
  );
}

export function MethodNote() {
  return (
    <p className="mt-10 text-[13px] text-ink-faint">
      Read-only: no order, swap or deposit address was created to produce these numbers.{" "}
      <OutboundLink href="https://github.com/ChainBench/OpenChainBench/blob/main/docs/methodology/privacy-routes.md" className="underline">
        Methodology and every route studied
      </OutboundLink>
      .
    </p>
  );
}

/** Overview / Monero / shielded Zcash tabs, on the hub and both asset
 *  pages, so a reader moves between the three without the breadcrumb. */
export function AssetSwitch({ current }: { current: "hub" | PrivacyAsset }) {
  const tabs = [
    { key: "hub", href: "/privacy-coins", label: "Overview", logo: null },
    { key: "XMR", href: "/privacy-coins/monero", label: "Monero", logo: "xmr" },
    { key: "ZEC", href: "/privacy-coins/zcash-shielded", label: "Zcash, shielded", logo: "zec" },
  ] as const;
  return (
    <nav aria-label="Privacy coin pages" className="mb-6 inline-flex flex-wrap gap-1 rounded-xl bg-ink/[0.04] p-1">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === current ? "page" : undefined}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all ${
            t.key === current ? "bg-paper text-ink shadow-sm ring-1 ring-ink/10" : "text-ink-soft hover:text-ink"
          }`}
        >
          {t.logo && <ProviderLogo slug={t.logo} name={t.label} size={16} />}
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Reported security incidents, one card per route, newest first. Kept
 *  out of the route table: an incident is context, not a ranking input,
 *  and a red badge on a row read as a verdict on the route. */
export function IncidentList({ assets }: { assets: PrivacyAsset[] }) {
  const rows = PRIVACY_ROUTES.filter((r) => r.incident && r.assets.some((a) => assets.includes(a))).sort((a, b) =>
    b.incident!.date.localeCompare(a.incident!.date),
  );
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="incidents-h" className="mb-14">
      <h2 id="incidents-h" className="display text-2xl sm:text-3xl text-ink mb-2">Reported incidents, by route</h2>
      <p className="text-ink-soft text-[15px] max-w-3xl mb-4">
        Security incidents reported at the routes measured here, dated and linked to their source. Listed for
        context: they do not change a route&apos;s figures or its rank.
      </p>
      <ul className="grid gap-3 md:grid-cols-2">
        {rows.map((r) => {
          const i = r.incident!;
          return (
            <li key={r.slug} className="rounded-2xl border border-ink/10 bg-paper p-4">
              <div className="flex items-center justify-between gap-3">
                <Link href={`/products/${r.slug}`} className="flex items-center gap-2 text-ink hover:underline">
                  <ProviderLogo slug={r.slug} name={r.name} size={22} />
                  {r.name}
                </Link>
                <time dateTime={i.date} className="label-mono text-ink-faint">{i.date}</time>
              </div>
              <p className="mt-2 text-[14px] text-ink-soft">{i.text}.</p>
              <OutboundLink href={i.source} rel="nofollow" target="_blank" className="mt-2 inline-block text-[12px] text-ink-faint underline underline-offset-4 hover:text-ink">
                Source: {new URL(i.source).hostname.replace(/^www\./, "")}
              </OutboundLink>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

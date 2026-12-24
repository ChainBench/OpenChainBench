"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ProviderLogo } from "@/components/provider-logo";
import { OutboundLink } from "@/components/outbound-link";
import { rankCohort, type CellRow } from "@/lib/privacy-best-route";
import type { RouteFacts } from "@/data/privacy-routes";

type AssetKey = "XMR" | "ZEC";
type Kind = "buy" | "sell";
type Amount = "25" | "100" | "1000" | "10000";

type Props = {
  initial: { asset: AssetKey; kind: Kind; amount: Amount };
  cells: Record<string, CellRow[]>;
  facts: RouteFacts[];
  maxSize: Record<string, { usd: number; method: "book" | "ladder" }>;
  refUSD: Record<string, number>;
  /** Median quote API latency, ms, by route|asset|kind (API routes only). */
  latencyMs?: Record<string, number>;
  /** The assets the picker offers; one asset hides the asset tabs (asset pages). */
  assets?: AssetKey[];
  /** Heading level text, so each page carries its own. */
  title?: string;
};

const AMOUNTS: { value: Amount; label: string }[] = [
  { value: "25", label: "$25" },
  { value: "100", label: "$100" },
  { value: "1000", label: "$1,000" },
  { value: "10000", label: "$10,000" },
];
const ACCENT: Record<AssetKey, string> = { XMR: "#f26822", ZEC: "#e5a50a" };

/** The bench page for a cell, so every number on the hub leads somewhere. */
export function benchFor(asset: AssetKey, kind: Kind): string {
  if (asset === "XMR") return kind === "buy" ? "buy-monero" : "sell-monero";
  return kind === "buy" ? "buy-zcash-shielded" : "sell-zcash";
}

const pct = (bps: number | null) => {
  if (bps == null) return "–";
  const p = bps / 100;
  return `${p.toFixed(Math.abs(p) < 1 ? 2 : 1)}%`;
};
const usd = (v: number) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}k` : v >= 100 ? `$${Math.round(v)}` : `$${v.toFixed(2)}`;
const dur = (s: number | null) =>
  s == null ? "–" : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;

function Tabs<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string; logo?: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="min-w-0">
      <p className="label-mono text-ink-faint mb-1.5">{label}</p>
      <div className="inline-flex flex-wrap gap-1 rounded-xl bg-ink/[0.04] p-1" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            onClick={() => onChange(o.value)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all ${
              o.value === value ? "bg-paper text-ink shadow-sm ring-1 ring-ink/10" : "text-ink-soft hover:text-ink"
            }`}
          >
            {o.logo && <ProviderLogo slug={o.logo} name={o.label} size={16} />}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Dated facts next to a route: EEA terms, a recent incident and, on a
 *  Zcash buy, a payout whose amount is public. Factual, never a rank. */
function Badges({ f, asset, kind }: { f: RouteFacts | undefined; asset: AssetKey; kind: Kind }) {
  if (!f) return null;
  const payoutPublic = asset === "ZEC" && kind === "buy" && f.visibility?.amountPublic === "yes";
  const eea = f.eea && (f.eea.state === "kyc" || f.eea.state === "no");
  if (!eea && !f.incident && !payoutPublic) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {eea && (
        <span className="rounded-full bg-ink/[0.05] px-2 py-0.5 text-[11px] text-ink-soft" title={f.eea.note}>
          EEA: {f.eea.state === "kyc" ? "KYC" : "not offered"}
        </span>
      )}
      {payoutPublic && (
        <span className="rounded-full bg-ink/[0.05] px-2 py-0.5 text-[11px] text-ink-soft" title={f.visibility?.note}>
          Payout amount public
        </span>
      )}
      {f.incident && (
        <OutboundLink href={f.incident.source} rel="nofollow" target="_blank" className="rounded-full bg-bad/10 px-2 py-0.5 text-[11px] text-bad hover:underline" title={f.incident.text}>
          Incident {f.incident.date}
        </OutboundLink>
      )}
    </span>
  );
}

export function PrivacyRoutePicker({ initial, cells, facts, maxSize, refUSD, latencyMs = {}, assets = ["XMR", "ZEC"], title }: Props) {
  const [asset, setAsset] = useState<AssetKey>(assets.includes(initial.asset) ? initial.asset : assets[0]);
  const [kind, setKind] = useState<Kind>(initial.kind);
  const [amount, setAmount] = useState<Amount>(initial.amount);

  useEffect(() => {
    const p = new URLSearchParams(assets.length > 1 ? { asset, kind, amount } : { kind, amount });
    window.history.replaceState(null, "", `${window.location.pathname}?${p.toString()}`);
  }, [asset, kind, amount, assets.length]);

  const factsBy = useMemo(() => new Map(facts.map((f) => [f.slug, f])), [facts]);
  const name = (s: string) => factsBy.get(s)?.name ?? s;
  // A route that does not carry this asset is not a route for it: hidden.
  const rows = useMemo(
    () => (cells[`${asset}|${kind}|${amount}`] ?? []).filter((r) => !(r.costBps == null && r.topReason === "not_listed")),
    [cells, asset, kind, amount],
  );
  const cohortRows = (c: "no_account" | "account") => rows.filter((r) => r.cohort === c);
  const ranked = { no_account: rankCohort(cohortRows("no_account")), account: rankCohort(cohortRows("account")) };
  const amt = Number(amount);
  const ref = refUSD[asset];
  const bench = benchFor(asset, kind);
  const dest = asset === "ZEC" && kind === "buy" ? " to an Orchard-only shielded address" : "";

  // What the reader gets for their amount, from the cost: a buy receives
  // asset units, a sale receives dollars of the counter-asset.
  const receives = (bps: number | null) => {
    if (bps == null) return null;
    const outUSD = amt * (1 - bps / 1e4);
    if (kind === "buy" && ref) return `${(outUSD / ref).toFixed(4)} ${asset}`;
    return `$${outUSD.toFixed(outUSD < 100 ? 2 : 0)}`;
  };
  const lost = (bps: number | null) => {
    if (bps == null) return null;
    const v = (amt * bps) / 1e4;
    return v < 0 ? `+${usd(-v)} gained` : usd(v);
  };
  // "vs best" compares within a cohort: the two are ranked apart.
  const bestCost = (c: "no_account" | "account") => Math.min(...ranked[c].map((r) => r.costBps ?? Infinity));

  // Only ranked routes are shown here; the bench page lists every measured
  // route with the condition it misses.
  const ordered = (c: "no_account" | "account") => ranked[c];
  const measured = rows.filter((r) => r.costBps != null).length;
  const shown = ranked.no_account.length + ranked.account.length;

  const apiOf = (route: string) => {
    const v = latencyMs[`${route}|${asset}|${kind}`];
    return v == null ? null : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
  };
  const sizeOf = (route: string) => {
    const ms = maxSize[`${route}|${asset}|${kind}`];
    return !ms || ms.usd <= 0 ? null : `${ms.method === "ladder" ? "≥ " : ""}${usd(ms.usd)}`;
  };

  // Cost of the same route at each amount: the shape of fixed fees vs depth.
  const curve = (route: string) =>
    AMOUNTS.map((a) => cells[`${asset}|${kind}|${a.value}`]?.find((r) => r.route === route)?.costBps ?? null);

  return (
    <section id="routes" aria-labelledby="picker-h" className="mb-14 scroll-mt-20">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <h2 id="picker-h" className="display text-2xl sm:text-3xl text-ink">{title ?? "Best route for a private swap: rate, fees, speed, uptime, liquidity"}</h2>
        <Link href={`/benchmarks/${bench}`} className="text-[13px] text-ink-soft hover:text-ink underline underline-offset-4">
          Full bench, charts and methodology →
        </Link>
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-3 rounded-2xl border border-ink/10 bg-paper-soft p-4 mb-6">
        {assets.length > 1 && (
          <Tabs label="Asset" value={asset} onChange={setAsset} options={[{ value: "XMR" as AssetKey, label: "Monero", logo: "xmr" }, { value: "ZEC" as AssetKey, label: "Zcash, shielded", logo: "zec" }].filter((o) => assets.includes(o.value))} />
        )}
        <Tabs label="Direction" value={kind} onChange={setKind} options={[{ value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }]} />
        <Tabs label="Amount" value={amount} onChange={setAmount} options={AMOUNTS} />
      </div>

      {shown > 0 && (
        <div className={`grid gap-4 mb-6 ${ranked.no_account[0] && ranked.account[0] ? "md:grid-cols-2" : ""}`}>
          {(["no_account", "account"] as const)
            .filter((c) => ranked[c][0])
            .map((c) => {
              const r = ranked[c][0];
              return (
                <div
                  key={c}
                  className="relative overflow-hidden rounded-2xl border border-ink/10 p-5"
                  style={{ background: `linear-gradient(135deg, ${ACCENT[asset]}14, transparent 60%)` }}
                >
                  <p className="label-mono text-ink-faint">
                    {c === "no_account" ? "No account" : "Exchange account (KYC)"} · best rate of {ranked[c].length} ranked
                  </p>
                  <Link href={`/products/${r.route}`} className="mt-2 flex items-center gap-3 group">
                    <ProviderLogo slug={r.route} name={name(r.route)} size={40} />
                    <span className="text-2xl text-ink group-hover:underline">{name(r.route)}</span>
                  </Link>
                  <div className="mt-2">
                    <Badges f={factsBy.get(r.route)} asset={asset} kind={kind} />
                  </div>
                  <div className="mt-4 grid grid-cols-3 gap-3">
                    <div>
                      <p className="label-mono text-ink-faint">All-in cost</p>
                      <p className="text-xl text-ink tabular-nums">{pct(r.costBps)}</p>
                    </div>
                    <div>
                      <p className="label-mono text-ink-faint">You {kind === "buy" ? "get" : "receive"}</p>
                      <p className="text-xl text-ink tabular-nums">{receives(r.costBps)}</p>
                    </div>
                    <div>
                      <p className="label-mono text-ink-faint">Cost in dollars</p>
                      <p className="text-xl text-ink tabular-nums">{lost(r.costBps)}</p>
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-ink/10 pt-3 text-[13px]">
                    {r.announcedS != null && (
                      <div>
                        <dt className="label-mono text-ink-faint">Speed</dt>
                        <dd className="text-ink tabular-nums">{dur(r.announcedS)} announced</dd>
                      </div>
                    )}
                    {apiOf(r.route) && (
                      <div>
                        <dt className="label-mono text-ink-faint">Quote API</dt>
                        <dd className="text-ink tabular-nums">{apiOf(r.route)}</dd>
                      </div>
                    )}
                    {r.availability != null && (
                      <div>
                        <dt className="label-mono text-ink-faint">Uptime 24h</dt>
                        <dd className="text-ink tabular-nums">{Math.round(r.availability * 1000) / 10}%</dd>
                      </div>
                    )}
                    {sizeOf(r.route) && (
                      <div>
                        <dt className="label-mono text-ink-faint">Max size &lt;1%</dt>
                        <dd className="text-ink tabular-nums">{sizeOf(r.route)}</dd>
                      </div>
                    )}
                    {factsBy.get(r.route) && (
                      <div>
                        <dt className="label-mono text-ink-faint">Funds</dt>
                        <dd className="text-ink">{factsBy.get(r.route)!.custody}</dd>
                      </div>
                    )}
                  </dl>
                </div>
              );
            })}
        </div>
      )}

      <p className="mb-1 text-[12px] text-ink-soft">
        Best rate: what you receive for your amount, every fee included (spread, trading and network fees, withdrawal),
        against one reference price. Ranked: routes that quoted this amount, deliver to this destination, answered 95% of
        probes over 24h, publish every fee and quoted in the last hour; within 0.10 point the faster announced route
        goes first.
      </p>
      <p className="mb-3 text-[13px] text-ink-faint">
        {kind === "buy" ? "Buying" : "Selling"} {AMOUNTS.find((a) => a.value === amount)?.label} of {asset}
        {dest}, every fee included, at one reference price{ref ? ` (${asset} $${ref.toFixed(2)})` : ""}.
      </p>

      {shown > 0 && (
      <div className="hidden md:block overflow-hidden rounded-2xl border border-ink/10">
        <table className="w-full text-[14px]">
          <thead className="bg-paper-soft text-left text-[12px] text-ink-faint">
            <tr>
              <th className="px-4 py-2.5 font-medium">Route</th>
              <th className="px-3 py-2.5 font-medium text-right">You {kind === "buy" ? "get" : "receive"}</th>
              <th className="px-3 py-2.5 font-medium text-right" title="Everything lost against the reference price: spread, fees, withdrawal">All-in cost</th>
              <th className="px-3 py-2.5 font-medium text-right">vs best</th>
              <th className="px-3 py-2.5 font-medium text-right" title="The route's own time estimate">Speed</th>
              <th className="px-3 py-2.5 font-medium text-right" title="Median time the route's API takes to answer a quote, 24h">Quote API</th>
              <th className="px-3 py-2.5 font-medium text-right" title="Probes answered with a price, 24h">Uptime</th>
              <th className="px-3 py-2.5 font-medium text-right" title="Largest trade under 1% all-in">Max size &lt;1%</th>
              <th className="px-3 py-2.5 font-medium">Cost by amount</th>
            </tr>
          </thead>
          {(["no_account", "account"] as const).filter((c) => ranked[c].length > 0).map((c) => (
            <tbody key={c}>
              <tr>
                <td colSpan={9} className="bg-ink/[0.02] px-4 py-1.5 label-mono text-ink-faint border-t border-ink/10">
                  {c === "no_account" ? "No account" : "Exchange account (KYC)"}
                </td>
              </tr>
              {ordered(c).map((r, i) => {
                const f = factsBy.get(r.route);
                const cv = curve(r.route);
                const maxCv = Math.max(...cv.map((v) => (v == null ? 0 : Math.abs(v))), 1);
                return (
                  <tr key={r.route} className="border-t border-ink/5 align-middle hover:bg-ink/[0.02]">
                    <td className="px-4 py-2.5">
                      <Link href={`/products/${r.route}`} className="flex items-center gap-2.5 group">
                        <span className="w-5 text-right text-[12px] tabular-nums text-ink-faint">{i + 1}</span>
                        <ProviderLogo slug={r.route} name={name(r.route)} size={24} />
                        <span className="text-ink group-hover:underline">{name(r.route)}</span>
                      </Link>
                      <div className="ml-[3.25rem]">
                        {f && <p className="text-[12px] text-ink-faint">{f.type} · {f.custody}</p>}
                        <Badges f={f} asset={asset} kind={kind} />
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink">{receives(r.costBps) ?? ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft">{pct(r.costBps)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-faint">
                      {r.costBps == null ? "" : r.costBps - bestCost(c) < 0.5 ? "best" : `+${pct(r.costBps - bestCost(c))}`}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft text-[13px]">{r.announcedS == null ? "" : dur(r.announcedS)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft text-[13px]">{apiOf(r.route) ?? ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft">{r.availability == null ? "" : `${Math.round(r.availability * 1000) / 10}%`}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft">{sizeOf(r.route) ?? ""}</td>
                    <td className="px-3 py-2.5">
                      <span className="flex items-end gap-1 h-6" title={AMOUNTS.map((a, k) => `${a.label}: ${pct(cv[k])}`).join(" · ")}>
                        {cv.map((v, k) => (
                          <span
                            key={k}
                            className="w-2.5 rounded-sm"
                            style={{
                              height: v == null ? 3 : `${Math.max(12, (Math.abs(v) / maxCv) * 100)}%`,
                              background: v == null ? "rgba(15,23,42,0.12)" : AMOUNTS[k].value === amount ? ACCENT[asset] : `${ACCENT[asset]}66`,
                            }}
                          />
                        ))}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>

      )}

      <div className="md:hidden space-y-2">
        {(["no_account", "account"] as const).flatMap((c) =>
          ordered(c).map((r, i) => {
            return (
              <div key={`${c}-${r.route}`} className="rounded-xl border border-ink/10 p-3">
                <Link href={`/products/${r.route}`} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <span className="text-[12px] tabular-nums text-ink-faint">{i + 1}</span>
                    <ProviderLogo slug={r.route} name={name(r.route)} size={22} />
                    <span className="text-ink">{name(r.route)}</span>
                    <span className="text-[11px] text-ink-faint">{c === "no_account" ? "No account" : "Account (KYC)"}</span>
                  </span>
                  <span className="tabular-nums text-ink">{pct(r.costBps)}</span>
                </Link>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px] text-ink-faint">
                  <span>You {kind === "buy" ? "get" : "receive"} {receives(r.costBps)}</span>
                  {r.costBps != null && r.costBps - bestCost(c) >= 0.5 && <span>+{pct(r.costBps - bestCost(c))} vs best</span>}
                  {r.announcedS != null && <span>{dur(r.announcedS)} announced</span>}
                  {apiOf(r.route) && <span>{apiOf(r.route)} quote</span>}
                  {r.availability != null && <span>{Math.round(r.availability * 1000) / 10}% uptime</span>}
                  {sizeOf(r.route) && <span>{sizeOf(r.route)} under 1%</span>}
                </div>
                <div className="mt-1.5">
                  <Badges f={factsBy.get(r.route)} asset={asset} kind={kind} />
                </div>
              </div>
            );
          }),
        )}
      </div>
      {[...ranked.no_account, ...ranked.account].some((r) => (r.costBps ?? 0) < 0) && (
        <p className="mt-3 text-[12px] text-ink-faint">
          A cost below zero is a real reading: that route paid more than the reference price at the time of the quote.
        </p>
      )}
      <p className="mt-3 text-[13px] text-ink-soft">
        <Link href={`/benchmarks/${bench}`} className="underline underline-offset-4 hover:text-ink">
          {measured > shown ? `All ${measured} measured routes` : "Every route"}, charts and history on the bench →
        </Link>
      </p>
    </section>
  );
}

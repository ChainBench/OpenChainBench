"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ProviderLogo } from "@/components/provider-logo";
import { OutboundLink } from "@/components/outbound-link";
import { conditions, eligibility, rankCohort, type CellRow } from "@/lib/privacy-best-route";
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
  v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `$${Math.round(v / 1e3)}k` : v >= 100 ? `$${Math.round(v)}` : `$${v.toFixed(2)}`;
const dur = (s: number | null) =>
  s == null ? "Not announced" : s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;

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

function ConditionDots({ row }: { row: CellRow }) {
  return (
    <span className="inline-flex items-center gap-1" aria-label="Ranking conditions">
      {conditions(row).map((c) => (
        <span
          key={c.id}
          title={`${c.label}: ${c.detail}`}
          className={`h-2.5 w-2.5 rounded-full ${c.ok === true ? "bg-good" : c.ok === false ? "bg-bad" : "bg-ink/20"}`}
        />
      ))}
    </span>
  );
}

function Checklist({ row }: { row: CellRow }) {
  return (
    <ul className="mt-3 space-y-1">
      {conditions(row).map((c) => (
        <li key={c.id} className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="flex items-center gap-2 text-ink-soft">
            <span aria-hidden className={c.ok === true ? "text-good" : c.ok === false ? "text-bad" : "text-ink-faint"}>
              {c.ok === true ? "✓" : c.ok === false ? "✗" : "?"}
            </span>
            {c.label}
          </span>
          <span className="text-ink-faint tabular-nums">{c.detail}</span>
        </li>
      ))}
    </ul>
  );
}

export function PrivacyRoutePicker({ initial, cells, facts, maxSize, refUSD }: Props) {
  const [asset, setAsset] = useState<AssetKey>(initial.asset);
  const [kind, setKind] = useState<Kind>(initial.kind);
  const [amount, setAmount] = useState<Amount>(initial.amount);

  useEffect(() => {
    const p = new URLSearchParams({ asset, kind, amount });
    window.history.replaceState(null, "", `${window.location.pathname}?${p.toString()}`);
  }, [asset, kind, amount]);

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
  const bestCost = Math.min(...[...ranked.no_account, ...ranked.account].map((r) => r.costBps ?? Infinity));

  // The closest route when none qualifies: the one missing the fewest
  // conditions, then the cheapest.
  const closest = (c: "no_account" | "account") =>
    cohortRows(c)
      .filter((r) => r.costBps != null)
      .sort((a, b) => {
        const miss = (r: CellRow) => conditions(r).filter((x) => x.ok !== true).length;
        return miss(a) - miss(b) || (a.costBps as number) - (b.costBps as number);
      })[0];

  const ordered = (c: "no_account" | "account") => {
    const top = ranked[c].map((r) => r.route);
    return [
      ...ranked[c],
      ...cohortRows(c)
        .filter((r) => !top.includes(r.route))
        .sort((a, b) => (a.costBps ?? Infinity) - (b.costBps ?? Infinity)),
    ];
  };

  // Cost of the same route at each amount: the shape of fixed fees vs depth.
  const curve = (route: string) =>
    AMOUNTS.map((a) => cells[`${asset}|${kind}|${a.value}`]?.find((r) => r.route === route)?.costBps ?? null);

  return (
    <section id="routes" aria-labelledby="picker-h" className="mb-14 scroll-mt-20">
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <h2 id="picker-h" className="display text-2xl sm:text-3xl text-ink">Find the cheapest route for your trade</h2>
        <Link href={`/benchmarks/${bench}`} className="text-[13px] text-ink-soft hover:text-ink underline underline-offset-4">
          Full bench, charts and methodology →
        </Link>
      </div>

      <div className="flex flex-wrap gap-x-6 gap-y-3 rounded-2xl border border-ink/10 bg-paper-soft p-4 mb-6">
        <Tabs label="Asset" value={asset} onChange={setAsset} options={[{ value: "XMR", label: "Monero", logo: "xmr" }, { value: "ZEC", label: "Zcash, shielded", logo: "zec" }]} />
        <Tabs label="Direction" value={kind} onChange={setKind} options={[{ value: "buy", label: "Buy" }, { value: "sell", label: "Sell" }]} />
        <Tabs label="Amount" value={amount} onChange={setAmount} options={AMOUNTS} />
      </div>

      <div className="grid gap-4 md:grid-cols-2 mb-6">
        {(["no_account", "account"] as const).map((c) => {
          const top = ranked[c][0];
          const near = top ? null : closest(c);
          const r = top ?? near;
          return (
            <div
              key={c}
              className="relative overflow-hidden rounded-2xl border border-ink/10 p-5"
              style={{ background: `linear-gradient(135deg, ${ACCENT[asset]}14, transparent 60%)` }}
            >
              <p className="label-mono text-ink-faint">
                {c === "no_account" ? "Without an account" : "With an account"} · {top ? "cheapest ranked route" : near ? "closest route, not ranked" : "no data yet"}
              </p>
              {r ? (
                <>
                  <Link href={`/products/${r.route}`} className="mt-2 flex items-center gap-3 group">
                    <ProviderLogo slug={r.route} name={name(r.route)} size={40} />
                    <span className="text-2xl text-ink group-hover:underline">{name(r.route)}</span>
                  </Link>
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
                  <p className="mt-2 text-[13px] text-ink-soft">
                    {dur(r.announcedS)} announced · {r.availability == null ? "–" : `${Math.round(r.availability * 1000) / 10}%`} available, 24h
                  </p>
                  {!top && <Checklist row={r} />}
                </>
              ) : (
                <p className="mt-2 text-ink-soft">The harness has not reported this case in the last 24 hours.</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-soft">
        <span className="text-ink">Ranked when all five hold:</span>
        {["Quoted this amount", "Delivers to this destination", "95% availability, 24h", "Every fee known", "Quoted in the last hour"].map((c, i) => (
          <span key={c} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-good" aria-hidden />
            {i + 1}. {c}
          </span>
        ))}
      </div>
      <p className="mb-3 text-[13px] text-ink-faint">
        {kind === "buy" ? "Buying" : "Selling"} {AMOUNTS.find((a) => a.value === amount)?.label} of {asset}
        {dest}, every fee included, at one reference price{ref ? ` (${asset} $${ref.toFixed(2)})` : ""}.
      </p>

      <div className="hidden md:block overflow-hidden rounded-2xl border border-ink/10">
        <table className="w-full text-[14px]">
          <thead className="bg-paper-soft text-left text-[12px] text-ink-faint">
            <tr>
              <th className="px-4 py-2.5 font-medium">Route</th>
              <th className="px-3 py-2.5 font-medium text-right">Cost</th>
              <th className="px-3 py-2.5 font-medium text-right">You {kind === "buy" ? "get" : "receive"}</th>
              <th className="px-3 py-2.5 font-medium text-right">vs best</th>
              <th className="px-3 py-2.5 font-medium">Cost by amount</th>
              <th className="px-3 py-2.5 font-medium text-right">Under 1%</th>
              <th className="px-3 py-2.5 font-medium">Time</th>
              <th className="px-3 py-2.5 font-medium">Conditions</th>
            </tr>
          </thead>
          {(["no_account", "account"] as const).map((c) => (
            <tbody key={c}>
              <tr>
                <td colSpan={8} className="bg-ink/[0.02] px-4 py-1.5 label-mono text-ink-faint border-t border-ink/10">
                  {c === "no_account" ? "Without an account" : "With an account"}
                </td>
              </tr>
              {ordered(c).map((r, i) => {
                const e = eligibility(r);
                const f = factsBy.get(r.route);
                const ms = maxSize[`${r.route}|${asset}|${kind}`];
                const cv = curve(r.route);
                const maxCv = Math.max(...cv.map((v) => (v == null ? 0 : Math.abs(v))), 1);
                return (
                  <tr key={r.route} className="border-t border-ink/5 align-middle hover:bg-ink/[0.02]">
                    <td className="px-4 py-2.5">
                      <Link href={`/products/${r.route}`} className="flex items-center gap-2.5 group">
                        <span className="w-5 text-right text-[12px] tabular-nums text-ink-faint">{e.eligible ? i + 1 : ""}</span>
                        <ProviderLogo slug={r.route} name={name(r.route)} size={24} />
                        <span className="text-ink group-hover:underline">{name(r.route)}</span>
                      </Link>
                      <div className="ml-[3.25rem] flex flex-wrap gap-1.5">
                        {f?.eea && (f.eea.state === "kyc" || f.eea.state === "no") && (
                          <span className="rounded-full bg-ink/[0.05] px-2 py-0.5 text-[11px] text-ink-soft">EEA: {f.eea.state === "kyc" ? "KYC" : "not offered"}</span>
                        )}
                        {f?.incident && (
                          <OutboundLink href={f.incident.source} rel="nofollow" target="_blank" className="rounded-full bg-bad/10 px-2 py-0.5 text-[11px] text-bad hover:underline" title={f.incident.text}>
                            Incident {f.incident.date}
                          </OutboundLink>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink">{pct(r.costBps)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft">{receives(r.costBps) ?? "–"}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-faint">
                      {r.costBps == null || !Number.isFinite(bestCost) ? "–" : r.costBps - bestCost < 0.5 ? "best" : `+${pct(r.costBps - bestCost)}`}
                    </td>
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
                    <td className="px-3 py-2.5 text-right tabular-nums text-ink-soft">
                      {!ms ? "–" : ms.usd <= 0 ? "None" : `${ms.method === "ladder" ? "≥ " : ""}${usd(ms.usd)}`}
                    </td>
                    <td className="px-3 py-2.5 text-ink-soft text-[13px]">{dur(r.announcedS)}</td>
                    <td className="px-3 py-2.5">
                      <span className="flex items-center gap-2">
                        <ConditionDots row={r} />
                        {!e.eligible && <span className="text-[12px] text-ink-faint">{e.why}</span>}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>

      <div className="md:hidden space-y-2">
        {(["no_account", "account"] as const).flatMap((c) =>
          ordered(c).map((r, i) => {
            const e = eligibility(r);
            return (
              <Link key={`${c}-${r.route}`} href={`/products/${r.route}`} className="block rounded-xl border border-ink/10 p-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <ProviderLogo slug={r.route} name={name(r.route)} size={22} />
                    <span className="text-ink">{name(r.route)}</span>
                    <span className="text-[11px] text-ink-faint">{c === "no_account" ? "No account" : "Account"}</span>
                  </span>
                  <span className="tabular-nums text-ink">{pct(r.costBps)}</span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[12px] text-ink-faint">
                  <span>{e.eligible ? `Ranked ${i + 1}` : e.why}</span>
                  <ConditionDots row={r} />
                </div>
              </Link>
            );
          }),
        )}
      </div>
      {rows.length === 0 && (
        <p className="rounded-2xl border border-ink/10 p-6 text-center text-ink-faint">The harness has not reported this case in the last 24 hours.</p>
      )}
    </section>
  );
}

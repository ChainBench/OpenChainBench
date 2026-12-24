"use client";

import Link from "next/link";
import { OutboundLink } from "@/components/outbound-link";
import { useEffect, useMemo, useState } from "react";
import { eligibility, rankCohort, type CellRow } from "@/lib/privacy-best-route";
import type { RouteFacts } from "@/data/privacy-routes";

type Props = {
  initial: { asset: "XMR" | "ZEC"; kind: "buy" | "sell"; amount: "25" | "100" | "1000" | "10000" };
  cells: Record<string, CellRow[]>;
  facts: RouteFacts[];
  maxSize: Record<string, { usd: number; method: "book" | "ladder" }>;
};

const ASSETS = [
  { value: "XMR", label: "Monero (XMR)" },
  { value: "ZEC", label: "Zcash, shielded (ZEC)" },
] as const;
const KINDS = [
  { value: "buy", label: "Buy" },
  { value: "sell", label: "Sell" },
] as const;
const AMOUNTS = [
  { value: "25", label: "$25" },
  { value: "100", label: "$100" },
  { value: "1000", label: "$1,000" },
  { value: "10000", label: "$10,000" },
] as const;

function bps(v: number | null): string {
  if (v == null) return "–";
  const pct = v / 100;
  return `${pct.toFixed(Math.abs(pct) < 1 ? 2 : 1)}%`;
}

function duration(s: number | null): string {
  if (s == null) return "Not announced";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

function usd(v: number): string {
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}k`;
  return `$${Math.round(v)}`;
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="label-mono text-ink-faint mb-1.5">{label}</legend>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            onClick={() => onChange(o.value)}
            className={`rounded-full border px-3 py-1.5 text-[13px] transition-colors ${
              o.value === value
                ? "border-ink bg-ink text-paper"
                : "border-rule bg-paper-soft text-ink-soft hover:border-ink/40"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function PrivacyRoutePicker({ initial, cells, facts, maxSize }: Props) {
  // The server read the URL, so the first render already shows the
  // reader's case and the HTML carries the table.
  const [asset, setAsset] = useState(initial.asset);
  const [kind, setKind] = useState(initial.kind);
  const [amount, setAmount] = useState(initial.amount);

  // Keep the URL shareable as the selection changes.
  useEffect(() => {
    const p = new URLSearchParams({ asset, kind, amount });
    window.history.replaceState(null, "", `${window.location.pathname}?${p.toString()}`);
  }, [asset, kind, amount]);

  const rows = useMemo(() => cells[`${asset}|${kind}|${amount}`] ?? [], [cells, asset, kind, amount]);
  const byCohort = useMemo(() => {
    const out = { no_account: [] as CellRow[], account: [] as CellRow[] };
    for (const r of rows) out[r.cohort].push(r);
    return out;
  }, [rows]);
  const ranked = {
    no_account: rankCohort(byCohort.no_account),
    account: rankCohort(byCohort.account),
  };
  const factsBy = new Map(facts.map((f) => [f.slug, f]));
  const name = (slug: string) => factsBy.get(slug)?.name ?? slug;
  const dest = asset === "ZEC" && kind === "buy" ? " to an Orchard-only shielded address" : "";

  const ordered = (cohort: "no_account" | "account") => {
    const rankedSlugs = ranked[cohort].map((r) => r.route);
    const rest = byCohort[cohort]
      .filter((r) => !rankedSlugs.includes(r.route))
      .sort((a, b) => (a.costBps ?? Infinity) - (b.costBps ?? Infinity));
    return [...ranked[cohort], ...rest];
  };

  return (
    <section aria-labelledby="picker-h" className="mb-12">
      <h2 id="picker-h" className="display text-2xl sm:text-3xl text-ink mb-4">
        The cheapest route for your case
      </h2>
      <div className="grid gap-4 sm:grid-cols-3 rounded-xl border border-rule bg-paper-soft p-4 mb-6">
        <Segmented label="Asset" options={ASSETS} value={asset} onChange={setAsset} />
        <Segmented label="Direction" options={KINDS} value={kind} onChange={setKind} />
        <Segmented label="Amount" options={AMOUNTS} value={amount} onChange={setAmount} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 mb-6">
        {(["no_account", "account"] as const).map((c) => {
          const top = ranked[c][0];
          return (
            <div key={c} className="rounded-xl border border-rule p-4">
              <p className="label-mono text-ink-faint">{c === "no_account" ? "No account" : "With an account"}</p>
              {top ? (
                <>
                  <p className="mt-1 text-2xl text-ink">
                    <Link href={`/products/${top.route}`} className="hover:underline">
                      {name(top.route)}
                    </Link>
                  </p>
                  <p className="text-ink-soft text-[15px]">
                    {bps(top.costBps)} all-in, 24h median · {duration(top.announcedS)}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-ink-soft text-[15px]">
                  {byCohort[c].length === 0
                    ? "No route measured for this case yet."
                    : "No route meets every condition for this case: quote at this amount, native delivery, 95% availability, every fee known."}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-ink-soft text-[14px] mb-3">
        {kind === "buy" ? "Buying" : "Selling"} {AMOUNTS.find((a) => a.value === amount)?.label} of {asset}
        {dest}. Cost is the value lost between what you send and what you receive, both at one reference price,
        every fee included. Ranked first, then the routes that do not meet a condition, with the reason.
      </p>
      <div className="overflow-x-auto rounded-xl border border-rule">
        <table className="w-full min-w-[720px] text-[14px]">
          <thead className="bg-paper-soft text-left text-ink-faint">
            <tr>
              <th className="px-3 py-2 font-medium">Route</th>
              <th className="px-3 py-2 font-medium">Access</th>
              <th className="px-3 py-2 font-medium text-right">Cost</th>
              <th className="px-3 py-2 font-medium text-right">Availability</th>
              <th className="px-3 py-2 font-medium">Announced time</th>
              <th className="px-3 py-2 font-medium text-right">Largest under 1%</th>
              <th className="px-3 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {(["no_account", "account"] as const).flatMap((c) =>
              ordered(c).map((r, i) => {
                const e = eligibility(r);
                const f = factsBy.get(r.route);
                const ms = maxSize[`${r.route}|${asset}|${kind}`];
                return (
                  <tr key={`${c}-${r.route}`} className="border-t border-rule align-top">
                    <td className="px-3 py-2">
                      <Link href={`/products/${r.route}`} className="text-ink hover:underline">
                        {name(r.route)}
                      </Link>
                      {f?.incident && (
                        <span className="block text-[12px] text-ink-faint">
                          Incident {f.incident.date}:{" "}
                          <OutboundLink href={f.incident.source} rel="nofollow" target="_blank" className="underline">
                            {f.incident.text}
                          </OutboundLink>
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-ink-soft">
                      {c === "no_account" ? "No account" : "Account"}
                      {f?.eea && f.eea.state !== "yes" && (
                        <span className="block text-[12px] text-ink-faint">EEA: {f.eea.note}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink">{bps(r.costBps)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink-soft">
                      {r.availability == null ? "–" : `${Math.round(r.availability * 1000) / 10}%`}
                    </td>
                    <td className="px-3 py-2 text-ink-soft">{duration(r.announcedS)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-ink-soft">
                      {!ms ? "–" : ms.usd <= 0 ? "None" : `${ms.method === "ladder" ? "≥ " : ""}${usd(ms.usd)}`}
                    </td>
                    <td className="px-3 py-2">
                      {e.eligible ? (
                        <span className="text-good">Ranked {i + 1}</span>
                      ) : (
                        <span className="text-ink-faint">{e.why}</span>
                      )}
                    </td>
                  </tr>
                );
              }),
            )}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-ink-faint">
                  No data for this case yet. The harness has not reported it in the last 24 hours.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Shown at the top of the privacy benches only: the way back to the hub and
 * the two asset pages, and the same measurement for the other coin, so the
 * benches read as one set rather than fifteen separate pages.
 */

import Link from "next/link";
import { PRIVACY_BENCHES } from "@/data/privacy-routes";
import { ProviderLogo } from "@/components/provider-logo";

/** The same measurement on the other coin, where one exists. */
const COUNTERPART: Record<string, string> = {
  "buy-monero": "buy-zcash-shielded",
  "buy-zcash-shielded": "buy-monero",
  "sell-monero": "sell-zcash",
  "sell-zcash": "sell-monero",
  "monero-order-book-depth": "zcash-order-book-depth",
  "zcash-order-book-depth": "monero-order-book-depth",
  "monero-route-availability": "zcash-route-availability",
  "zcash-route-availability": "monero-route-availability",
  "monero-max-trade-size": "zcash-max-trade-size",
  "zcash-max-trade-size": "monero-max-trade-size",
  "monero-swap-api-latency": "zcash-swap-api-latency",
  "zcash-swap-api-latency": "monero-swap-api-latency",
};

export function isPrivacyBench(slug: string): boolean {
  return PRIVACY_BENCHES.some((b) => b.slug === slug);
}

export function PrivacyBenchSwitch({ slug }: { slug: string }) {
  const bench = PRIVACY_BENCHES.find((b) => b.slug === slug);
  if (!bench) return null;
  const asset = bench.assets.length === 1 ? bench.assets[0] : null;
  const other = COUNTERPART[slug] ? PRIVACY_BENCHES.find((b) => b.slug === COUNTERPART[slug]) : undefined;
  const tab = (href: string, label: string, logo: string | null, active: boolean) => (
    <Link
      key={href}
      href={href}
      aria-current={active ? "page" : undefined}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-all ${
        active ? "bg-paper text-ink shadow-sm ring-1 ring-ink/10" : "text-ink-soft hover:text-ink"
      }`}
    >
      {logo && <ProviderLogo slug={logo} name={label} size={16} />}
      {label}
    </Link>
  );
  return (
    <nav aria-label="Privacy coin benchmarks" className="mt-4 flex flex-wrap items-center gap-3">
      <span className="inline-flex flex-wrap gap-1 rounded-xl bg-ink/[0.04] p-1">
        {tab("/privacy-coins", "Privacy coins", null, false)}
        {tab("/privacy-coins/monero", "Monero", "xmr", asset === "XMR")}
        {tab("/privacy-coins/zcash-shielded", "Zcash, shielded", "zec", asset === "ZEC")}
      </span>
      {other && (
        <Link href={`/benchmarks/${other.slug}`} className="text-[13px] text-ink-soft underline underline-offset-4 hover:text-ink">
          Same bench for {other.assets[0] === "XMR" ? "Monero" : "Zcash"}: {other.title} →
        </Link>
      )}
    </nav>
  );
}

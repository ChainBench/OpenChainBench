/**
 * The two blocks that explain what the selector means before any number:
 * what "no account" and "account (KYC)" cover, route by route, and what a
 * privacy coin hides on chain and what it does not. Facts only, from
 * PRIVACY_ROUTES (dated, sourced). Nothing here ranks routes by privacy or
 * says how to avoid an identity check.
 */

import Link from "next/link";
import { PRIVACY_ROUTES, type PrivacyAsset, type RouteFacts } from "@/data/privacy-routes";
import { ProviderLogo } from "@/components/provider-logo";

function RouteChip({ r }: { r: RouteFacts }) {
  const sub =
    r.cohort === "account"
      ? r.eea.state === "no"
        ? r.eea.note
        : r.visibility?.amountPublic === "no"
          ? "Order book · withdraws ZEC to shielded addresses"
          : "Order book · custodial"
      : `${r.type} · ${r.custody}`;
  return (
    <li>
      <Link href={`/products/${r.slug}`} className="group flex items-start gap-2.5 rounded-xl border border-ink/10 bg-paper px-3 py-2 hover:border-ink/25">
        <ProviderLogo slug={r.slug} name={r.name} size={22} />
        <span className="min-w-0">
          <span className="block text-[14px] text-ink group-hover:underline">{r.name}</span>
          <span className="block text-[12px] text-ink-faint">{sub}</span>
        </span>
      </Link>
    </li>
  );
}

/** `live`: routes that returned a price in 24h. When given, only those are
 *  listed, so a route whose pool is not open yet is not presented as one. */
export function AccessExplainer({ assets, live }: { assets: PrivacyAsset[]; live?: Set<string> }) {
  const of = (c: RouteFacts["cohort"]) =>
    PRIVACY_ROUTES.filter((r) => r.cohort === c && r.assets.some((a) => assets.includes(a)) && (!live || live.size === 0 || live.has(r.slug)));
  const noAcc = of("no_account");
  const acc = of("account");
  const kycOnTerms = noAcc.filter((r) => r.eea.state === "kyc");
  const shieldedOut = acc.filter((r) => r.visibility?.amountPublic === "no");
  const has = (re: RegExp) => noAcc.some((r) => re.test(r.type));
  return (
    <section aria-labelledby="access-h" className="mb-14">
      <h2 id="access-h" className="display text-2xl sm:text-3xl text-ink mb-2">No account or an exchange account (KYC): what the two columns mean</h2>
      <p className="text-ink-soft text-[15px] max-w-3xl mb-5">
        Every figure on this page is split in two, because the two groups answer different needs and are never ranked against each other.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-ink/10 bg-paper-soft p-5">
          <p className="label-mono text-ink-faint">No account · {noAcc.length} routes</p>
          <h3 className="mt-1 text-xl text-ink">No sign-up before a swap</h3>
          <ul className="mt-2 space-y-1.5 text-[14px] text-ink-soft list-disc pl-5">
            <li>You send one coin and receive the other at an address you give. No account is opened to get a quote or start a swap.</li>
            {has(/atomic|peer/i) && <li>Atomic swaps settle wallet to wallet with no operator holding the funds; the peer-to-peer venue holds them in a multisig escrow.</li>}
            {has(/instant/i) && <li>Instant exchanges hold the funds for the minutes of the swap, and their terms can reserve the right to ask for identity documents on a given swap.{kycOnTerms.map((r) => <span key={r.slug}> {r.name}: {r.eea.note}.</span>)}</li>}
            {has(/cross-chain|intent|bridge|router/i) && <li>Cross-chain protocols and swap routers settle through their own vaults, bridges or solvers, with no sign-up.</li>}
            <li>Amounts are quoted from $25 to $10,000, the range these routes are built for.</li>
          </ul>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">{noAcc.map((r) => <RouteChip key={r.slug} r={r} />)}</ul>
        </div>
        <div className="rounded-2xl border border-ink/10 bg-paper-soft p-5">
          <p className="label-mono text-ink-faint">Exchange account (KYC) · {acc.length} exchanges</p>
          <h3 className="mt-1 text-xl text-ink">An account on a centralized exchange</h3>
          <ul className="mt-2 space-y-1.5 text-[14px] text-ink-soft list-disc pl-5">
            <li>You open an account and, under each exchange&apos;s terms, verify your identity (KYC) before trading or withdrawing.</li>
            <li>The exchange holds the coins while they sit on the account. The cost here is the order book walked at the amount, plus the taker fee and the withdrawal fee to your own wallet.</li>
            <li>Order books carry the largest sizes: the largest trade under 1% is measured exactly, by bisection on the live book.</li>
            <li>Listings depend on where you live: an exchange that does not offer the coin in your region is flagged on its row.</li>
            {assets.includes("ZEC") && (
              <li>
                For Zcash, most exchanges withdraw to transparent addresses only
                {shieldedOut.length > 0 && <>; {shieldedOut.map((r) => r.name).join(", ")} documents shielded withdrawals</>}.
              </li>
            )}
          </ul>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">{acc.map((r) => <RouteChip key={r.slug} r={r} />)}</ul>
        </div>
      </div>
    </section>
  );
}

const ONCHAIN: Record<PrivacyAsset, { title: string; hidden: string[]; visible: string[] }> = {
  XMR: {
    title: "What a Monero swap hides, and what it does not",
    hidden: [
      "On the Monero chain, sender, receiver and amount are hidden by default (ring signatures, one-time stealth addresses, RingCT). Every XMR transfer works this way: there is no transparent mode.",
    ],
    visible: [
      "The other leg stays public on its own chain: the BTC, ETH or stablecoin you send or receive can be followed like any transfer there.",
      "The route itself sees what you gave it: the addresses on both sides and the amounts, and on an exchange the identity of the account.",
    ],
  },
  ZEC: {
    title: "What a shielded Zcash swap hides, and what it does not",
    hidden: [
      "A shielded address (Orchard, inside a unified address) hides sender, receiver and amount, as Monero does by default.",
    ],
    visible: [
      "A transparent address (t1…) is public like Bitcoin: anyone can read its balance and history. Many routes only pay to one, which is why the buy bench ranks only routes that pay a shielded address.",
      "Coins paid to a transparent address and then shielded leave a public trace of that first step.",
      "The other leg stays public on its own chain, and the route sees the addresses and amounts you gave it. Some routes make the payout amount readable even on a shielded payment; their row carries a badge.",
    ],
  },
};

export function OnChainExplainer({ assets }: { assets: PrivacyAsset[] }) {
  return (
    <section aria-labelledby="onchain-h" className="mb-14">
      <h2 id="onchain-h" className="display text-2xl sm:text-3xl text-ink mb-4">
        {assets.length === 1 ? ONCHAIN[assets[0]].title : "What a privacy coin swap hides, and what it does not"}
      </h2>
      <div className={`grid gap-4 ${assets.length > 1 ? "lg:grid-cols-2" : ""}`}>
        {assets.map((a) => (
          <div key={a} className="rounded-2xl border border-ink/10 bg-paper p-5">
            {assets.length > 1 && (
              <p className="mb-2 flex items-center gap-2 text-ink">
                <ProviderLogo slug={a.toLowerCase()} name={a} size={22} />
                {a === "XMR" ? "Monero" : "Shielded Zcash"}
              </p>
            )}
            <p className="label-mono text-good">Hidden on chain</p>
            <ul className="mt-1 mb-3 space-y-1 text-[14px] text-ink-soft list-disc pl-5">{ONCHAIN[a].hidden.map((t) => <li key={t}>{t}</li>)}</ul>
            <p className="label-mono text-ink-faint">Still visible</p>
            <ul className="mt-1 space-y-1 text-[14px] text-ink-soft list-disc pl-5">{ONCHAIN[a].visible.map((t) => <li key={t}>{t}</li>)}</ul>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Facts about each privacy-coin route that no probe measures: custody,
 * account, EEA availability, what stays publicly visible, recent security
 * incidents, and the routes left out of benches 320 and 321 with their
 * reason. Every entry was read on the date it carries, from the source it
 * names; docs/methodology/privacy-routes.md is the long form.
 *
 * Neutral by rule: these are dated, factual columns. Nothing here ranks a
 * route by how private it is, and nothing here is advice on how to avoid an
 * identity check.
 */

export type PrivacyAsset = "XMR" | "ZEC";
export type Cohort = "no_account" | "account";
export type TriState = "yes" | "no" | "unverified";

export type RouteFacts = {
  slug: string;
  name: string;
  cohort: Cohort;
  type: string;
  custody: string;
  assets: PrivacyAsset[];
  /** EEA availability for the route's assets, as stated by the route. */
  eea: { state: TriState | "kyc"; note: string };
  /** Bench 321 visibility columns, ZEC routes only. */
  visibility?: {
    /** Is the amount of the payout readable by anyone on chain? */
    amountPublic: TriState;
    /** Must the refund address be transparent? */
    refundTransparent: TriState;
    /** Is the deposit address of a sale transparent? */
    saleDepositTransparent: TriState;
    note: string;
  };
  incident?: { date: string; text: string; source: string };
  source: string;
  readOn: string;
};

const READ = "2026-12-24";

export const PRIVACY_ROUTES: RouteFacts[] = [
  {
    slug: "eigenwallet",
    name: "eigenwallet",
    cohort: "no_account",
    type: "Atomic swap, BTC to XMR",
    custody: "Non-custodial",
    assets: ["XMR"],
    eea: { state: "yes", note: "No geographic restriction found" },
    source: "https://eigenwallet.org",
    readOn: READ,
  },
  {
    slug: "basicswap",
    name: "BasicSwap",
    cohort: "no_account",
    type: "Atomic swap offer book",
    custody: "Non-custodial",
    assets: ["XMR"],
    eea: { state: "yes", note: "No geographic restriction found" },
    source: "https://basicswapdex.com",
    readOn: READ,
  },
  {
    slug: "retoswap",
    name: "RetoSwap",
    cohort: "no_account",
    type: "Peer to peer, Haveno",
    custody: "2-of-3 multisig escrow with an arbitrator",
    assets: ["XMR"],
    eea: { state: "yes", note: "No geographic restriction found" },
    incident: {
      date: "2026-06-17",
      text: "Trading suspended after a Haveno protocol attack; a 2026-05-21 exploit of about $2.7M is reported by a secondary source only",
      source: "https://haveno.markets",
    },
    source: "https://retoswap.com",
    readOn: READ,
  },
  {
    slug: "bitcoinvn",
    name: "BitcoinVN",
    cohort: "no_account",
    type: "Instant exchange",
    custody: "Custodial during the swap",
    assets: ["XMR", "ZEC"],
    eea: { state: "yes", note: "No EEA restriction found in its KYC/AML policy" },
    visibility: {
      amountPublic: "unverified",
      refundTransparent: "unverified",
      saleDepositTransparent: "no",
      note: "Separate zecshielded method for deposits and payouts; whether a refund can be shielded is not stated",
    },
    source: "https://bitcoinvn.io/llms.txt",
    readOn: READ,
  },
  {
    slug: "changenow",
    name: "ChangeNOW",
    cohort: "no_account",
    type: "Instant exchange",
    custody: "Custodial during the swap",
    assets: ["XMR", "ZEC"],
    eea: { state: "kyc", note: "Terms make KYC mandatory for EU residents (section 3.2, updated 2026-09-17)" },
    visibility: {
      amountPublic: "yes",
      refundTransparent: "yes",
      saleDepositTransparent: "yes",
      note: "Its address validator refused every unified address it was given, so payouts are transparent",
    },
    incident: {
      date: "2026-10-15",
      text: "Website integration flaw exposed emails and transaction details; funds not at risk",
      source: "https://en.cryptonomist.ch/2026/10/16/changenow-now-ai/",
    },
    source: "https://changenow.io/terms-of-use/changenow-terms",
    readOn: READ,
  },
  {
    slug: "exolix",
    name: "Exolix",
    cohort: "no_account",
    type: "Instant exchange",
    custody: "Custodial during the swap",
    assets: ["XMR"],
    eea: { state: "yes", note: "No named EU restriction in its terms" },
    incident: {
      date: "2026-05-28",
      text: "A researcher showed partners' swap history could be dumped",
      source: "https://rastersec.com/blog/exolix-swapper-dump",
    },
    source: "https://exolix.com/developers",
    readOn: READ,
  },
  {
    slug: "wagyu",
    name: "Wagyu",
    cohort: "no_account",
    type: "Swap router with an XMR bridge",
    custody: "Custodial during the swap",
    assets: ["XMR"],
    eea: { state: "yes", note: "Not restricted; Cuba, Iran, North Korea excluded" },
    incident: {
      date: "2026-11-20",
      text: "Deployer key of its wrapped XMR1 token stolen, about $13M of XMR1 sold; native XMR not affected; resumed 2026-11-24",
      source: "https://www.kucoin.com/news/flash/wagyu-resumes-operations-after-13m-xmr1-theft-most-users-reimbursed",
    },
    source: "https://docs.wagyu.xyz/changelog",
    readOn: READ,
  },
  {
    slug: "thorchain",
    name: "THORChain",
    cohort: "no_account",
    type: "Cross-chain AMM",
    custody: "Non-custodial protocol (TSS vaults)",
    assets: ["XMR", "ZEC"],
    eea: { state: "yes", note: "Permissionless protocol" },
    visibility: {
      amountPublic: "yes",
      refundTransparent: "yes",
      saleDepositTransparent: "yes",
      note: "Pays t1, t3 and tex1 addresses only; a sale deposits to a TEX address, which accepts transparent coins only (ZIP 320)",
    },
    source: "https://gitlab.com/thorchain/thornode",
    readOn: READ,
  },
  {
    slug: "maya",
    name: "Maya Protocol",
    cohort: "no_account",
    type: "Cross-chain AMM",
    custody: "Non-custodial protocol (TSS vaults)",
    assets: ["ZEC"],
    eea: { state: "yes", note: "Permissionless protocol" },
    visibility: {
      amountPublic: "yes",
      refundTransparent: "unverified",
      saleDepositTransparent: "yes",
      note: "Refused the Orchard-only address and accepted one carrying a transparent receiver; ZEC trading halted on 2026-12-24",
    },
    source: "https://gitlab.com/mayachain/mayanode",
    readOn: READ,
  },
  {
    slug: "near-intents",
    name: "NEAR Intents",
    cohort: "no_account",
    type: "Intent network with a Zcash bridge",
    custody: "Custodial during the swap (bridge and solvers)",
    assets: ["ZEC"],
    eea: { state: "unverified", note: "Restricted list of 21 countries in its terms" },
    visibility: {
      amountPublic: "yes",
      refundTransparent: "yes",
      saleDepositTransparent: "unverified",
      note: "Its Zcash bridge hard-codes an all-zero outgoing viewing key (BRIDGE_OVK = [0u8; 32]): anyone can decrypt the recipient, amount and memo of a shielded payout",
    },
    incident: {
      date: "2026-10-01",
      text: "About $3.8M exploited through an Omni bridge bug; services halted, full compensation pledged",
      source: "https://theblock.co/news/ecosystems/2026-10-01-near-intents-halts-services-after-3-8-million-exploit-promises-full-compensation-417404",
    },
    source: "https://docs.near-intents.org",
    readOn: READ,
  },
  {
    slug: "kraken",
    name: "Kraken",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["XMR", "ZEC"],
    eea: { state: "no", note: "XMR not offered to EEA clients since 2024-10-31; ZEC has EUR pairs" },
    visibility: {
      amountPublic: "yes",
      refundTransparent: "yes",
      saleDepositTransparent: "unverified",
      note: "Withdrawals to z-addresses not supported (support article 360001474826, updated 2026-12-15)",
    },
    source: "https://support.kraken.com/articles/support-for-monero-xmr-in-europe",
    readOn: READ,
  },
  {
    slug: "bitfinex",
    name: "Bitfinex",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["XMR", "ZEC"],
    eea: { state: "unverified", note: "Not stated for these assets" },
    visibility: { amountPublic: "unverified", refundTransparent: "unverified", saleDepositTransparent: "unverified", note: "Shielded withdrawals not documented" },
    source: "https://www.bitfinex.com/fees",
    readOn: READ,
  },
  {
    slug: "whitebit",
    name: "WhiteBIT",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["XMR", "ZEC"],
    eea: { state: "unverified", note: "Not stated for these assets" },
    visibility: { amountPublic: "unverified", refundTransparent: "unverified", saleDepositTransparent: "unverified", note: "Shielded withdrawals not documented" },
    source: "https://whitebit.com",
    readOn: READ,
  },
  {
    slug: "hitbtc",
    name: "HitBTC",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["XMR", "ZEC"],
    eea: { state: "unverified", note: "Not stated for these assets" },
    visibility: { amountPublic: "yes", refundTransparent: "yes", saleDepositTransparent: "unverified", note: "ZEC address check accepts t1 and t3 only" },
    source: "https://hitbtc.com",
    readOn: READ,
  },
  {
    slug: "binance",
    name: "Binance",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["ZEC"],
    eea: { state: "unverified", note: "No 2026 primary source on ZEC in the EEA" },
    visibility: { amountPublic: "unverified", refundTransparent: "unverified", saleDepositTransparent: "yes", note: "Deposits with shielded inputs are not credited" },
    source: "https://www.binance.com/en/fee/schedule",
    readOn: READ,
  },
  {
    slug: "bitget",
    name: "Bitget",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["ZEC"],
    eea: { state: "unverified", note: "Not stated for ZEC" },
    visibility: { amountPublic: "unverified", refundTransparent: "unverified", saleDepositTransparent: "unverified", note: "Shielded withdrawals not documented" },
    source: "https://www.bitget.com",
    readOn: READ,
  },
  {
    slug: "gemini",
    name: "Gemini",
    cohort: "account",
    type: "Centralized exchange",
    custody: "Custodial",
    assets: ["ZEC"],
    eea: { state: "unverified", note: "Not stated for ZEC" },
    visibility: {
      amountPublic: "no",
      refundTransparent: "unverified",
      saleDepositTransparent: "no",
      note: "Withdraws ZEC to shielded (Orchard, unified) addresses; shielded deposits since 2026-11-24",
    },
    source: "https://www.gemini.com/blog/shielded-zcash-deposits-are-now-available-on-gemini",
    readOn: READ,
  },
  {
    slug: "godex",
    name: "Godex",
    cohort: "no_account",
    type: "Instant exchange",
    custody: "Custodial during the swap",
    assets: ["XMR", "ZEC"],
    eea: { state: "unverified", note: "Not stated in its terms" },
    visibility: { amountPublic: "yes", refundTransparent: "yes", saleDepositTransparent: "yes", note: "ZEC address check accepts transparent addresses only" },
    source: "https://api.godex.io/api",
    readOn: READ,
  },
  {
    slug: "fixedfloat",
    name: "FixedFloat",
    cohort: "no_account",
    type: "Instant exchange (displayed rate)",
    custody: "Custodial during the swap",
    assets: ["ZEC"],
    eea: { state: "unverified", note: "Not stated for ZEC" },
    visibility: { amountPublic: "unverified", refundTransparent: "unverified", saleDepositTransparent: "unverified", note: "Shielded payouts not documented" },
    source: "https://ff.io/api",
    readOn: READ,
  },
  ...(["htx", "poloniex", "mexc", "gate", "coinbase", "okx", "kucoin"] as const).map((slug) => ({
    slug,
    name: { htx: "HTX", poloniex: "Poloniex", mexc: "MEXC", gate: "Gate", coinbase: "Coinbase", okx: "OKX", kucoin: "KuCoin" }[slug],
    cohort: "account" as const,
    type: "Centralized exchange",
    custody: "Custodial",
    assets: (slug === "htx" || slug === "poloniex" ? ["XMR", "ZEC"] : ["ZEC"]) as PrivacyAsset[],
    eea: { state: "unverified" as const, note: "Not stated for these assets" },
    visibility: {
      amountPublic: (slug === "coinbase" || slug === "kucoin" ? "yes" : "unverified") as TriState,
      refundTransparent: (slug === "coinbase" || slug === "kucoin" ? "yes" : "unverified") as TriState,
      saleDepositTransparent: "unverified" as TriState,
      note: slug === "coinbase" || slug === "kucoin" ? "Withdraws ZEC to transparent addresses only" : "Shielded withdrawals not documented",
    },
    source: {
      htx: "https://www.htx.com",
      poloniex: "https://poloniex.com",
      mexc: "https://www.mexc.com",
      gate: "https://www.gate.com",
      coinbase: "https://www.coinbase.com/price/zcash",
      okx: "https://www.okx.com",
      kucoin: "https://www.kucoin.com",
    }[slug],
    readOn: READ,
  })),
];

export function routeFacts(slug: string): RouteFacts | undefined {
  return PRIVACY_ROUTES.find((r) => r.slug === slug);
}

/** The benches behind the hub, in reading order. */
export type PrivacyBench = {
  slug: string;
  number: string;
  title: string;
  question: string;
  /** The asset pages that list the bench; the wrapped-token bench covers both. */
  assets: readonly PrivacyAsset[];
  /** What the bench measures, for grouping on the pages. */
  group: "cost" | "reliability" | "speed" | "liquidity" | "shielded" | "wrapped";
};

export const PRIVACY_BENCHES: readonly PrivacyBench[] = [
  { slug: "buy-monero", number: "320", title: "Buy Monero", question: "Best rate to buy XMR, with and without an account", assets: ["XMR"], group: "cost" },
  { slug: "sell-monero", number: "321", title: "Sell Monero", question: "Best rate to sell XMR for BTC or stablecoins", assets: ["XMR"], group: "cost" },
  { slug: "buy-zcash-shielded", number: "322", title: "Buy shielded Zcash", question: "Best rate for ZEC paid to an Orchard address", assets: ["ZEC"], group: "cost" },
  { slug: "sell-zcash", number: "323", title: "Sell Zcash", question: "Best rate to sell ZEC", assets: ["ZEC"], group: "cost" },
  { slug: "zcash-shielded-address-support", number: "324", title: "Shielded address support", question: "Which routes accept an Orchard-only address", assets: ["ZEC"], group: "shielded" },
  { slug: "monero-order-book-depth", number: "325", title: "Monero book depth", question: "XMR resting within 1% of mid, by exchange", assets: ["XMR"], group: "liquidity" },
  { slug: "zcash-order-book-depth", number: "326", title: "Zcash book depth", question: "ZEC resting within 1% of mid, by exchange", assets: ["ZEC"], group: "liquidity" },
  { slug: "wrapped-privacy-coin-premium", number: "327", title: "Wrapped token premium", question: "How far HXMR, XMR2, XMRN and UZEC trade from the real coin", assets: ["XMR", "ZEC"], group: "wrapped" },
  { slug: "monero-swap-liquidity", number: "328", title: "Monero swap liquidity", question: "Live atomic swap and P2P offers for XMR", assets: ["XMR"], group: "liquidity" },
  { slug: "monero-route-availability", number: "329", title: "Monero route uptime", question: "Which XMR routes answer with a price, 24h", assets: ["XMR"], group: "reliability" },
  { slug: "zcash-route-availability", number: "330", title: "Zcash route uptime", question: "Which ZEC routes answer with a price, 24h", assets: ["ZEC"], group: "reliability" },
  { slug: "monero-max-trade-size", number: "331", title: "Largest Monero trade under 1%", question: "How much XMR each route takes for under 1% all-in", assets: ["XMR"], group: "liquidity" },
  { slug: "zcash-max-trade-size", number: "332", title: "Largest Zcash trade under 1%", question: "How much ZEC each route takes for under 1% all-in", assets: ["ZEC"], group: "liquidity" },
  { slug: "monero-swap-api-latency", number: "333", title: "Monero swap API speed", question: "How fast each XMR swap API answers a quote", assets: ["XMR"], group: "speed" },
  { slug: "zcash-swap-api-latency", number: "334", title: "Zcash swap API speed", question: "How fast each ZEC swap API answers a quote", assets: ["ZEC"], group: "speed" },
];

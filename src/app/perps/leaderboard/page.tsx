import Link from "next/link";
import type { Metadata } from "next";
import {
  getPerpTraderBoard,
  PERP_VENUE_NAMES,
  REVALIDATE_SECONDS,
} from "@/lib/perp-traders";
import type {
  PerpTradersBoard,
  PerpTraderRow,
  PerpWindow,
} from "@/types/perp-traders";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd, buildBreadcrumbJsonLd, buildFaqPageJsonLd } from "@/lib/jsonld";
import { buildCitationMeta, CREATOR_PUBLISHER, DATASET_LICENSE } from "@/lib/dataset-jsonld";
import { SITE } from "@/data/site";
import { LeaderboardClient } from "./leaderboard-client";
import { venueExplorerUrl } from "./venue-links";

const URL_PATH = "/perps/leaderboard";
const PAGE_URL = `${SITE.url}${URL_PATH}`;

// Venue names come from the live registry so the copy never hard-codes a
// list that can drift from what the board actually fetches.
const VENUE_LIST = andList(PERP_VENUE_NAMES); // "Hyperliquid, Extended and Pacifica"

const RAW_TITLE = `Perp trader PnL leaderboard: ${PERP_VENUE_NAMES.join(", ")}`;
// 50-60 char budget before the site suffix; fall back to a count when the
// venue list outgrows it.
const TITLE =
  RAW_TITLE.length <= 60
    ? RAW_TITLE
    : `Perp trader PnL leaderboard: ${PERP_VENUE_NAMES.length} venues, 24h, 7d, 30d`;
const DESCRIPTION = `Perp traders ranked by PnL over 24 hours, 7 days and 30 days on ${VENUE_LIST}, as each venue reports it. No-volume accounts dropped.`;

const FAQ = [
  {
    q: "How is PnL measured on each venue?",
    a: "As each venue publishes it. Extended and Pacifica publish perp PnL marked to market. Hyperliquid publishes the change in total account value, which also moves with spot, vault and staking balances, so its rows are tagged account value. Every row is ranked on that one number, with the trader's volume shown beside it.",
  },
  {
    q: "Why can one wallet appear more than once?",
    a: "One row is one trader on one venue. The same wallet trading on two venues shows as two rows, because each venue is its own account system and only EVM venues even share an address. Solana rows (Pacifica) rank in the same table but never fold into an EVM wallet.",
  },
  {
    q: "What does no-volume dropped mean?",
    a: "Accounts with zero trading volume in the window are removed. Raw venue boards are full of accounts showing large profit on no volume, which is spot, vault, staking or airdrop drift rather than trading.",
  },
  {
    q: "How fresh are the figures?",
    a: `Each venue's board is read live and cached for ${Math.round(REVALIDATE_SECONDS / 60)} minutes, and the page is cached for the same again, so a row can be up to ${Math.round((REVALIDATE_SECONDS * 2) / 60)} minutes old. The read time is shown under the table.`,
  },
];

export async function generateMetadata(): Promise<Metadata> {
  const board = await getPerpTraderBoard().catch(() => null);
  const hasData = !!board && board.venues.length > 0;
  const base = pageMetadata({ path: URL_PATH, title: TITLE, description: DESCRIPTION });
  return {
    ...base,
    robots: { index: hasData, follow: true },
    other: buildCitationMeta({
      title: TITLE,
      url: PAGE_URL,
      asOfIso: board?.updatedAt ?? null,
    }),
  };
}

export const revalidate = 600;

// ── small server-side formatters ─────────────────────────────────────
function fmtUsd(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return "n/a";
  const neg = v < 0;
  const a = Math.abs(v);
  let s: string;
  if (a >= 1e9) s = `$${(a / 1e9).toFixed(2)}B`;
  else if (a >= 1e6) s = `$${(a / 1e6).toFixed(2)}M`;
  else if (a >= 1e3) s = `$${(a / 1e3).toFixed(1)}K`;
  else s = `$${a.toFixed(0)}`;
  return neg ? `-${s}` : s;
}
function shortAddr(a: string): string {
  return a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}
function andList(xs: string[]): string {
  if (xs.length <= 1) return xs[0] ?? "";
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}
const BASIS_LABEL: Record<string, string> = {
  account: "account value",
  mtm: "perp PnL",
  realized: "realized PnL",
};

/** Top row by PnL in a window, among rows that traded (volume > 0). */
function topBy(board: PerpTradersBoard, w: PerpWindow): PerpTraderRow | undefined {
  return board.rows
    .filter((r) => (r.volume[w] ?? 0) > 0 && r.pnl[w] !== undefined)
    .sort((a, b) => (b.pnl[w] as number) - (a.pnl[w] as number))[0];
}

export default async function PerpTraderLeaderboardPage() {
  const board = await getPerpTraderBoard();
  const asOf = board.updatedAt;
  const asOfDate = asOf ? new Date(asOf) : null;
  const asOfText = asOfDate
    ? `${asOfDate.toISOString().slice(0, 10)} ${asOfDate.toISOString().slice(11, 16)} UTC`
    : "the latest run";

  const top24 = topBy(board, "24h");
  const top7 = topBy(board, "7d");
  const top30 = topBy(board, "30d");
  const traderCount = new Set(
    board.rows
      .filter((r) => (r.volume["24h"] ?? 0) > 0)
      .map((r) => `${r.venue}:${r.address}`),
  ).size;

  const maxAgeMin = Math.round((REVALIDATE_SECONDS * 2) / 60);

  // ItemList of the current 24h leaders, a machine-readable ranking claim.
  const itemListTop = board.rows
    .filter((r) => (r.volume["24h"] ?? 0) > 0 && r.pnl["24h"] !== undefined)
    .sort((a, b) => (b.pnl["24h"] as number) - (a.pnl["24h"] as number))
    .slice(0, 20);

  const datasetJsonLd = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "@id": `${PAGE_URL}#dataset`,
    name: TITLE,
    description: DESCRIPTION,
    url: PAGE_URL,
    license: DATASET_LICENSE,
    creator: CREATOR_PUBLISHER,
    publisher: CREATOR_PUBLISHER,
    isAccessibleForFree: true,
    ...(asOf ? { dateModified: asOf } : {}),
    variableMeasured: [
      "PnL over 24h (USD)",
      "PnL over 7d (USD)",
      "PnL over 30d (USD)",
      "Traded volume (USD)",
      "Account equity (USD)",
    ],
  };
  const webPageJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: TITLE,
    description: DESCRIPTION,
    url: PAGE_URL,
    isPartOf: { "@id": `${SITE.url}/#site` },
    ...(asOf ? { dateModified: asOf } : {}),
  };
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    ...buildBreadcrumbJsonLd([
      { name: "Home", item: SITE.url },
      { name: "Perps", item: `${SITE.url}/perps` },
      { name: "Trader leaderboard" },
    ]),
  };
  const itemListJsonLd =
    itemListTop.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Top perp traders by 24-hour PnL on ${VENUE_LIST}`,
          itemListOrder: "https://schema.org/ItemListOrderDescending",
          numberOfItems: itemListTop.length,
          itemListElement: itemListTop.map((r, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: r.address,
            item: venueExplorerUrl(r.venue, r.address) ?? undefined,
          })),
        }
      : null;
  const faqJsonLd = buildFaqPageJsonLd(
    FAQ,
    PAGE_URL,
    null,
    "Perp trader leaderboard: frequently asked questions",
  );

  return (
    <article className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-12">
      {[webPageJsonLd, datasetJsonLd, breadcrumbJsonLd, itemListJsonLd, faqJsonLd]
        .filter(Boolean)
        .map((node, i) => (
          <script
            key={i}
            type="application/ld+json"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
            dangerouslySetInnerHTML={{ __html: safeJsonLd(node as Record<string, unknown>) }}
          />
        ))}

      <nav aria-label="Breadcrumb" className="text-xs text-ink-muted">
        <Link href="/" className="lnk">Home</Link> ·{" "}
        <Link href="/perps" className="lnk">Perps</Link> ·{" "}
        <span className="text-ink-soft">Trader leaderboard</span>
      </nav>

      <header className="pb-2 mt-3">
        <p className="font-sans text-[10px] uppercase tracking-[0.2em] text-ink-faint font-medium">
          Perps · cross-venue
        </p>
        <h1 className="mt-2 display text-4xl sm:text-5xl tracking-tight text-ink">
          Perp trader leaderboard by PnL
        </h1>
        <p className="mt-4 max-w-3xl text-base sm:text-lg text-ink-muted leading-snug">
          Traders ranked by the PnL each venue publishes, over 24 hours, 7
          days or 30 days. One row is one trader on one venue: the wallet on
          the left, the venue on the right.
        </p>
        {top24 && (
          <p className="mt-4 max-w-3xl text-sm text-ink-soft leading-relaxed">
            As of {asOfText}, {shortAddr(top24.address)} on {top24.venueName}{" "}
            shows the highest 24-hour PnL on this board: {fmtUsd(top24.pnl["24h"])}{" "}
            on {fmtUsd(top24.volume["24h"])} of volume ({BASIS_LABEL[top24.basis]}).{" "}
            {traderCount.toLocaleString("en-US")} traders with volume are ranked
            across {board.venues.length} venue
            {board.venues.length === 1 ? "" : "s"}.
            {top7 && top30 && (
              <>
                {" "}Over 7 days the highest PnL is {shortAddr(top7.address)} on{" "}
                {top7.venueName} at {fmtUsd(top7.pnl["7d"])}; over 30 days,{" "}
                {shortAddr(top30.address)} on {top30.venueName} at{" "}
                {fmtUsd(top30.pnl["30d"])}.
              </>
            )}
          </p>
        )}
      </header>

      <LeaderboardClient board={board} />

      <p className="mt-3 text-xs text-ink-muted">
        Venue boards read at {asOfText}. Each read is cached for{" "}
        {Math.round(REVALIDATE_SECONDS / 60)} minutes and the page for the same
        again, so a row can be up to {maxAgeMin} minutes old.
      </p>

      {board.venues.length > 0 && (
        <section className="mt-16">
          <h2 className="display text-xl sm:text-2xl text-ink">
            Top traders by venue
          </h2>
          <div className="mt-6 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {board.venues.map((v) => {
              const rows = board.rows
                .filter(
                  (r) =>
                    r.venue === v.slug &&
                    (r.volume["24h"] ?? 0) > 0 &&
                    r.pnl["24h"] !== undefined,
                )
                .sort((a, b) => (b.pnl["24h"] as number) - (a.pnl["24h"] as number))
                .slice(0, 10);
              if (rows.length === 0) return null;
              return (
                <div key={v.slug}>
                  <h3 className="display text-base text-ink">
                    Top traders on {v.name} by 24-hour PnL
                  </h3>
                  <table className="mt-3 w-full text-sm">
                    <tbody>
                      {rows.map((r, i) => {
                        const url = venueExplorerUrl(r.venue, r.address);
                        return (
                          <tr key={r.address} className="border-t border-rule">
                            <td className="py-1.5 pr-2 tabular text-xs text-ink-faint">
                              {i + 1}
                            </td>
                            <td className="py-1.5 pr-2 font-mono text-[12px] text-ink">
                              {url ? (
                                <a href={url} title={r.address} target="_blank" rel="noopener noreferrer" className="lnk">
                                  {shortAddr(r.address)}
                                </a>
                              ) : (
                                <span title={r.address}>{shortAddr(r.address)}</span>
                              )}
                            </td>
                            <td className="py-1.5 text-right tabular text-ink-soft">
                              {fmtUsd(r.pnl["24h"])}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <Link
                    href={`/products/${v.slug}`}
                    className="mt-2 inline-block text-xs lnk text-ink-soft"
                  >
                    {v.name} on OpenChainBench
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <Methodology venueCount={board.venues.length} faq={FAQ} />

      <p className="mt-12 text-xs text-ink-muted">
        Venue-level volume, fees and funding live on the{" "}
        <Link href="/perps" className="lnk text-ink-soft">
          perps hub
        </Link>
        . For the deepest single-venue view, see our audit of Hyperliquid&apos;s
        published leaderboard at{" "}
        <Link href="/hyperliquid/traders" className="lnk text-ink-soft">
          Hyperliquid traders
        </Link>
        .
      </p>
    </article>
  );
}

function Methodology({
  venueCount,
  faq,
}: {
  venueCount: number;
  faq: { q: string; a: string }[];
}) {
  return (
    <>
      <section className="mt-14 card-soft rounded-xl p-6 sm:p-8">
        <h2 className="display text-xl text-ink">How this is measured</h2>
        <ul className="mt-4 grid gap-3 text-sm text-ink-soft leading-relaxed max-w-3xl">
          <li>
            <strong className="text-ink">PnL as each venue publishes it.</strong>{" "}
            Extended and Pacifica publish perp PnL, marked to market.
            Hyperliquid publishes the change in account value, which also moves
            with spot, vault and staking balances, so its rows carry an{" "}
            <em>account value</em> tag. All rows are ranked on that one number:
            read a Hyperliquid row with its volume next to it.
          </li>
          <li>
            <strong className="text-ink">Traders only.</strong> Rows with no
            trading volume in the window are dropped. A row with little volume
            and a large PnL stays: that can be a position held through the
            window or, on Hyperliquid, a balance outside perps. The long version
            is on <Link href="/hyperliquid/traders" className="lnk">our Hyperliquid audit</Link>.
          </li>
          <li>
            <strong className="text-ink">One row per venue.</strong> A wallet
            active on two venues appears twice. Each venue is its own account
            system and only EVM venues share an address; Solana rows (Pacifica)
            rank in the same table but never fold into an EVM wallet.
          </li>
          <li>
            <strong className="text-ink">{venueCount || "The launch"} venues.</strong>{" "}
            Each is read from its own public leaderboard. A venue unreachable on
            a refresh is left out of that run, never shown as zeros.
          </li>
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="display text-xl text-ink">Questions</h2>
        <dl className="mt-4 grid gap-4 max-w-3xl">
          {faq.map((f) => (
            <div key={f.q} className="card-soft rounded-xl p-5">
              <dt className="text-sm font-medium text-ink">{f.q}</dt>
              <dd className="mt-1.5 text-sm text-ink-soft leading-relaxed">{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

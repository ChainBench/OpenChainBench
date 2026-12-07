import Link from "next/link";
import { getPerpTraderBoard, REVALIDATE_SECONDS } from "@/lib/perp-traders";
import { pageMetadata } from "@/lib/page-metadata";
import { safeJsonLd } from "@/lib/jsonld";
import { LeaderboardClient } from "./leaderboard-client";

const TITLE = "Best perp traders, across every venue";
const DESCRIPTION =
  "Live leaderboard of the top perpetuals traders ranked by PnL across Hyperliquid, Extended and Pacifica. Daily, weekly and monthly, by wallet, trading only.";

export const metadata = pageMetadata({
  path: "/perps/leaderboard",
  title: TITLE,
  description: DESCRIPTION,
});

// ISR: the board's data layer caches each venue read for REVALIDATE_SECONDS;
// aligning the route's revalidate means a render never does more work than
// the data layer already allows.
export const revalidate = 600;

export default async function PerpTraderLeaderboardPage() {
  const board = await getPerpTraderBoard();

  return (
    <article className="mx-auto max-w-6xl px-4 sm:px-6 py-8 sm:py-12">
      <script
        type="application/ld+json"
        // biome-ignore lint/security/noDangerouslySetInnerHtml: serialized via safeJsonLd
        dangerouslySetInnerHTML={{
          __html: safeJsonLd({
            "@context": "https://schema.org",
            "@type": "WebPage",
            name: TITLE,
            description: DESCRIPTION,
            url: "https://openchainbench.com/perps/leaderboard",
            isPartOf: {
              "@type": "WebSite",
              name: "OpenChainBench",
              url: "https://openchainbench.com",
            },
          }),
        }}
      />

      <header className="pb-2">
        <p className="font-sans text-[10px] uppercase tracking-[0.2em] text-ink-faint font-medium">
          Perps · cross-venue
        </p>
        <h1 className="mt-2 display text-4xl sm:text-5xl tracking-tight text-ink">
          Best perp traders
        </h1>
        <p className="mt-4 max-w-3xl text-base sm:text-lg text-ink-muted leading-snug">
          The top traders by PnL across major perp venues, in one table.
          Pick a window, tick the venues you care about. One row is one
          trader on one venue — left the wallet, right where they trade.
        </p>
      </header>

      <LeaderboardClient board={board} />

      <Methodology venueCount={board.venues.length} />

      <p className="mt-12 text-xs text-ink-muted">
        Venue-level volume, fees and funding live on the{" "}
        <Link href="/perps" className="lnk text-ink-soft">
          perps hub
        </Link>
        . The Hyperliquid board, audited in depth, is on{" "}
        <Link href="/hyperliquid/traders" className="lnk text-ink-soft">
          /hyperliquid/traders
        </Link>
        .
      </p>
    </article>
  );
}

function Methodology({ venueCount }: { venueCount: number }) {
  return (
    <section className="mt-14 card-soft rounded-xl p-6 sm:p-8">
      <h2 className="display text-xl text-ink">How this is measured</h2>
      <ul className="mt-4 grid gap-3 text-sm text-ink-soft leading-relaxed max-w-3xl">
        <li>
          <strong className="text-ink">Same metric for all.</strong> Net PnL
          over the window, in USD, read from each venue&apos;s own public
          leaderboard. The {venueCount || "launch"} venues shown report it
          mark-to-market (position value included), so they rank
          apples-to-apples; a venue that only publishes realized PnL would
          be tagged <em>realized</em> in its row rather than ranked silently
          against a different number.
        </li>
        <li>
          <strong className="text-ink">Traders only.</strong> Rows with zero
          trading volume in the window are dropped. Raw venue boards are full
          of accounts showing large &quot;profit&quot; on no volume — that is
          spot, vault, staking or airdrop drift, not trading. Keeping them
          would publish the flattering half of the fact (the long version of
          why is on <Link href="/hyperliquid/traders" className="lnk">/hyperliquid/traders</Link>).
        </li>
        <li>
          <strong className="text-ink">One row per venue.</strong> A wallet
          active on two venues appears twice, by design: each venue is its own
          account system and only EVM venues even share an address. The
          &quot;From&quot; column says where each row comes from; Solana rows
          (Pacifica) are tagged and rank in the same table but never fold into
          an EVM wallet.
        </li>
        <li>
          <strong className="text-ink">Freshness.</strong> Each venue&apos;s
          board is read live and cached for {Math.round(REVALIDATE_SECONDS / 60)}{" "}
          minutes. A venue that is unreachable on a refresh is simply left out
          of that run, never shown as zeros.
        </li>
      </ul>
    </section>
  );
}

import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";

export const runtime = "nodejs";
// Share cards change slowly; crawlers fetch them constantly. A day's
// revalidate keeps satori off the hot path. Matches the /perps card.
export const revalidate = 86400;
export const alt =
  "Perp trader leaderboard by PnL on Hyperliquid, Extended and Pacifica, daily, weekly and monthly.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  return renderHubOG({
    kicker: "Perp trader leaderboard",
    headline: "Perp trader leaderboard by PnL.",
    subline:
      "Top wallets by PnL on Hyperliquid, Extended and Pacifica: daily, weekly and monthly.",
  });
}

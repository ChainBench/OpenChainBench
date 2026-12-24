import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";

export const runtime = "nodejs";
export const revalidate = 86400;
export const alt = "Buy or sell Monero and shielded Zcash: the all-in cost of every route, with and without an account, at $25 to $10,000.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  return renderHubOG({
    kicker: "Privacy coins",
    headline: "Monero and shielded Zcash, every route priced.",
    subline:
      "All-in cost to buy or sell XMR and ZEC delivered to a shielded address, with and without an account, at four amounts. Refreshed every 10 minutes.",
  });
}

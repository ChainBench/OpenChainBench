import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";
import { isDevOnlyRoute } from "@/lib/removed-benches";

export const runtime = "nodejs";
export const revalidate = 86400;
export const alt = "Buy or sell Monero (XMR), the all-in cost of every route, with and without an account, at $25 to $10,000.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  // Same gate as the page: no card for a route production does not serve.
  if (isDevOnlyRoute("/privacy-coins/monero")) return new Response("Not found", { status: 404 });
  return renderHubOG({
    kicker: "Privacy coins · Monero",
    headline: "Monero, every route priced.",
    subline: "All-in cost to buy or sell XMR on atomic swaps, P2P, instant exchanges and order books, at four amounts. Refreshed every 10 minutes.",
  });
}

import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";
import { isDevOnlyRoute } from "@/lib/removed-benches";

export const runtime = "nodejs";
export const revalidate = 86400;
export const alt = "Buy Zcash to an Orchard-only shielded address, the all-in cost of every route that pays one, at $25 to $10,000.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  // Same gate as the page: no card for a route production does not serve.
  if (isDevOnlyRoute("/privacy-coins/zcash-shielded")) return new Response("Not found", { status: 404 });
  return renderHubOG({
    kicker: "Privacy coins · Zcash, shielded",
    headline: "Shielded Zcash, every route priced.",
    subline: "Which routes pay ZEC to an Orchard-only address, and what each costs, with and without an account. Refreshed every 10 minutes.",
  });
}

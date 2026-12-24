import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";

export const runtime = "nodejs";
export const revalidate = 86400;
export const alt = "Buy Zcash to an Orchard-only shielded address, the all-in cost of every route that pays one, at $25 to $10,000.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  return renderHubOG({
    kicker: "Privacy coins · Zcash, shielded",
    headline: "Shielded Zcash, every route priced.",
    subline: "Which routes pay ZEC to an Orchard-only address, and what each costs, with and without an account. Refreshed every 10 minutes.",
  });
}

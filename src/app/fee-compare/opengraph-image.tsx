import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";

export const runtime = "nodejs";
// Share cards change slowly (title, leader, headline value); crawlers
// and link unfurlers fetch them constantly. Without a revalidate the
// image was regenerated (satori, ~1-2 s of CPU) on every request.
export const revalidate = 86400;
export const alt = "Perp DEX fee comparison. Compare taker fees between any two venues on one asset.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  return renderHubOG({
    kicker: "Fee compare",
    headline: "Perp DEX fees, head to head.",
    subline:
      "Pick two venues, an asset and a trade size: the taker fee each one charges. Live rates, no API key.",
  });
}

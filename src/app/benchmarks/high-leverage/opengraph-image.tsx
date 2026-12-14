import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";

export const runtime = "nodejs";
export const revalidate = 86400;
export const alt =
  "500x and 1000x perps: Gains, Nova, Papertrade, Aster Shield and moon.com on the same trade, by cost and expected result.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
  return renderHubOG({
    kicker: "High-leverage perps",
    headline: "500x and 1000x: who leaves you the most.",
    subline:
      "Gains, Nova, Papertrade, Aster Shield and moon.com on the same trade: what each takes from a win, and what the trade is worth on average.",
  });
}

import { OG_SIZE, renderHubOG } from "@/lib/og-hub-template";

export const runtime = "nodejs";
export const revalidate = 86400;
export const alt =
	"Gains Network stats. Daily volume, fees, open interest, traders and GNS mint and burn on every chain, read from the chain.";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function OG() {
	return renderHubOG({
		kicker: "Gains Network",
		headline: "Gains, day by day.",
		subline:
			"Volume, fees, open interest and traders on every chain, plus GNS minted and burned. One row per closed UTC day, no Dune query.",
	});
}

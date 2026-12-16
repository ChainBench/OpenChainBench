import type { HubPageCardData } from "@/components/hub-page-card";
import {
  HIGH_LEVERAGE_DESCRIPTION,
  HIGH_LEVERAGE_PATH,
  HIGH_LEVERAGE_TITLE,
} from "@/lib/high-leverage-page";
import { VENUE_SETS } from "@/lib/perp-cost-model";

export const HUB_PAGES: HubPageCardData[] = [
  {
    href: HIGH_LEVERAGE_PATH,
    title: HIGH_LEVERAGE_TITLE,
    summary: HIGH_LEVERAGE_DESCRIPTION,
    category: "Trading",
    venues: [...new Set(VENUE_SETS.highLeverage.map((venue) => venue.name))],
    kind: "High-leverage calculator",
  },
];

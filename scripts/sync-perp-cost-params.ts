import { readFileSync } from "node:fs";
import path from "node:path";
import { computeEvModel } from "@/lib/perp-cost-ev";
import { computeCostModel, type Market, VENUES } from "@/lib/perp-cost-model";
import { writeOrCheck } from "./generated-files";

const root = path.resolve(__dirname, "..");
const harness = path.join(root, "harnesses/perp-cohort-stats/cmd/script");
const MARGIN_USD = 1000;
const MARKETS: readonly Market[] = ["BTC", "ETH"];
const MOVES = [0.0002, 0.001, 0.002, 0.005];

const HARNESS_PRODUCT: Record<string, string> = {
  "gains-degen": "gains-x500",
  "gains-1000": "gains-x1000",
  "nova-degen": "nova-x500",
  "nova-1000": "nova-x1000",
  papertrade: "papertrade",
  "aster-shield-profit": "aster-shield-profit",
  "aster-shield-flat": "aster-shield-flat",
  moon: "moon",
};

type Vector = {
  product: string;
  market: Market;
  leverage: number;
  move: number;
  roomPct: number;
  evPct: number;
};

function vectorAt(id: string, product: string, market: Market, leverage: number, move: number): Vector | null {
  const cost = computeCostModel({ margin: MARGIN_USD, leverage, market, move, side: "long" });
  const ev = computeEvModel(cost).rows.find((r) => r.row.venue.id === id);
  if (!ev || ev.row.roomPct === null) return null;
  return { product, market, leverage, move, roomPct: ev.row.roomPct, evPct: ev.evShareOfMargin * 100 };
}

function productVectors(id: string, product: string): Vector[] {
  const venue = VENUES.find((v) => v.id === id);
  if (!venue) throw new Error(`${id} is not a venue of the perp cost tool`);
  return MARKETS.flatMap((market) => {
    const max = venue.maxLeverage[market];
    if (max === undefined) return [];
    return [...new Set([500, 1000, max])].flatMap((leverage) =>
      MOVES.map((move) => vectorAt(id, product, market, leverage, move)).filter((v) => v !== null),
    );
  });
}

function vectors(): Vector[] {
  return Object.entries(HARNESS_PRODUCT).flatMap(([id, product]) => productVectors(id, product));
}

writeOrCheck(
  [
    {
      target: path.join(harness, "perp_cost_params.json"),
      content: readFileSync(path.join(root, "src/data/perp-high-leverage-params.json"), "utf8"),
    },
    {
      target: path.join(harness, "testdata/perp_cost_ev_vectors.json"),
      content: `${JSON.stringify(vectors(), null, 2)}\n`,
    },
  ],
  "pnpm perp-cost:harness",
);

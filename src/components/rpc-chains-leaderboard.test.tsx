import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { RpcHubChain } from "@/lib/rpc-hub-shape";
import { chainHrefs } from "@/lib/row-link";
import { RpcChainsLeaderboard } from "./rpc-chains-leaderboard";

const router = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
  bfcacheId: "test",
};

const chain = (slug: string): RpcHubChain => ({
  chain: slug,
  slug: `${slug}-rpc`,
  name: slug,
  benchTitle: slug,
  providerCount: 3,
  best: null,
  regions: {},
  providers: [],
  updatedAt: "2026-12-28T00:00:00Z",
});

test("only chains with a hub page get a hub link", () => {
  const slugs = ["ethereum", "acala", "icon"];
  const html = renderToStaticMarkup(
    <AppRouterContext.Provider value={router}>
      <RpcChainsLeaderboard rows={slugs.map(chain)} chainHubs={chainHrefs(slugs)} />
    </AppRouterContext.Provider>,
  );
  expect([...html.matchAll(/href="(\/chains\/[^"]+)"/g)].map((m) => m[1])).toEqual(["/chains/ethereum"]);
  expect(html).toContain("/benchmarks/acala-rpc");
});

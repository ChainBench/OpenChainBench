import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FeeCompareMethod } from "./fee-compare-method";

const REPO = "https://github.com/ChainBench/OpenChainBench";
const saved = process.env.VERCEL_GIT_COMMIT_SHA;

afterEach(() => {
  if (saved === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA;
  else process.env.VERCEL_GIT_COMMIT_SHA = saved;
});

const sourceLinks = () =>
  [...renderToStaticMarkup(<FeeCompareMethod />).matchAll(/href="([^"]+)"/g)]
    .map(([, href]) => new URL(href.replaceAll("&amp;", "&"), "https://x.test"))
    .map((url) => url.searchParams.get("to") ?? "")
    .map((to) => to.split("?")[0])
    .filter((target) => target.startsWith(REPO));

describe("FeeCompareMethod", () => {
  test("links the code of the deployed commit", () => {
    process.env.VERCEL_GIT_COMMIT_SHA = "0148be35b63e";
    const links = sourceLinks();
    expect(links).toContain(`${REPO}/tree/0148be35b63e/src/lib/fee-compare`);
    expect(links.every((href) => href.includes("/0148be35b63e/"))).toBe(true);
  });

  test("links dev outside a Vercel deployment", () => {
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    expect(sourceLinks()).toContain(
      `${REPO}/blob/dev/src/lib/fee-compare/orderbook.ts`,
    );
  });
});

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import OG from "./opengraph-image";
import TwitterImage from "./twitter-image";
import { staticShareCard } from "@/lib/static-share-card";

const SLUG = "reserve-report-freshness";
const CARD = "public/share/reserve-report-freshness.png";

const props = (slug: string) => ({
  params: Promise.resolve({ slug }),
  id: Promise.resolve("default"),
});

describe("bench share images", () => {
  it.each([
    ["opengraph", OG],
    ["twitter", TwitterImage],
  ])("%s serves the static card of bench 318", async (_, route) => {
    const expected = await readFile(join(process.cwd(), CARD));
    const res = await route(props(SLUG));
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await res.arrayBuffer()).equals(expected)).toBe(true);
  });

  it("leaves other benches on the generated card", async () => {
    expect(await staticShareCard("rpc-latency")).toBeNull();
  });
});

import { readFile } from "node:fs/promises";
import { join } from "node:path";

const STATIC_SHARE_CARDS: Record<string, string> = {
  "reserve-report-freshness": "public/share/reserve-report-freshness.png",
};

export async function staticShareCard(slug: string): Promise<Response | null> {
  const file = STATIC_SHARE_CARDS[slug];
  if (!file) return null;
  const png = await readFile(join(process.cwd(), file));
  return new Response(new Uint8Array(png), {
    headers: {
      "content-type": "image/png",
      "X-Robots-Tag": "noindex",
      "cache-control": "public, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}

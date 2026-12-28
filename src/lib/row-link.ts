import { CHAIN_BY_SLUG, canonicalChainSlug } from "@/lib/chains";
import { isRegion } from "@/lib/brand";
// Not from @/lib/providers: that pulls the materialize store (ioredis)
// behind it, and this module is reached from a client component.
import { isHexAddressSlug } from "@/lib/slug-shape";
import type { Benchmark, ProviderResult } from "@/types/benchmark";

export function chainHref(slug: string): string | null {
  const canon = canonicalChainSlug(slug);
  return CHAIN_BY_SLUG.has(canon) ? `/chains/${canon}` : null;
}

export function chainHrefs(slugs: string[]): Record<string, string> {
  return Object.fromEntries(
    slugs.flatMap((slug) => {
      const href = chainHref(slug);
      return href ? [[slug, href]] : [];
    }),
  );
}

/**
 * Where a ledger row points.
 *
 * Every bench linked its rows to `/products/<slug>`, which is right when
 * the row is a provider and wrong when it is a chain. On the Blockchains
 * benches that produced, measured on 41 rows of bench 273:
 *
 *   3 rows 404      (/products/cyber, /products/manta, /products/morph)
 *   10 rows 308     to the /chains page, via a hand-kept list in next.config
 *   27 rows 200     with a canonical pointing at /chains/<slug> anyway
 *   1 row  200      to a different subject entirely (/products/hyperliquid
 *                   is the perp venue, not the chain)
 *
 * So a page in the sitemap at priority 0.95 spent its entire outbound link
 * budget on 404s, redirect hops and self-declared duplicates. The same
 * template is live on production for l1-finality, l2-block-time and
 * network-fees, where 38 of 41 links are redirects.
 *
 * A chain row links to the chain hub, which is the canonical document for
 * it and returns 200 directly. Everything else is unchanged.
 *
 * Returns null when the row should render as plain text: a region, a raw
 * address, or a chain the registry does not know.
 */
export function rowHref(
  benchmark: Pick<Benchmark, "category">,
  r: Pick<ProviderResult, "slug">,
): string | null {
  if (isRegion(r.slug) || isHexAddressSlug(r.slug)) return null;
  if (benchmark.category === "Blockchains") return chainHref(r.slug);
  return `/products/${r.slug}`;
}

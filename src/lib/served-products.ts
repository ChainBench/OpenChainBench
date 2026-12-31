import { canonicalize } from "@/lib/providers";

export function servedProductSlug(
  slug: string,
  productSlugs: readonly string[],
): string | null {
  const canonical = canonicalize(slug).slug;
  return productSlugs.some((s) => s.toLowerCase() === canonical) ? canonical : null;
}

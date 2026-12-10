import { perpProductSlug } from "@/lib/perp-product-slug";
import { PERP_VENUES } from "@/lib/perp-stats";

export function perpVenueDisplayName(slug: string): string {
  const venue = PERP_VENUES.find(
    (v) => v.slug === slug || perpProductSlug(v.slug) === slug,
  );
  return venue?.name ?? slug;
}

export function perpVenueNames(
  venues: readonly { venue: string }[],
): Record<string, string> {
  return Object.fromEntries(
    venues.map(({ venue }) => [venue, perpVenueDisplayName(venue)]),
  );
}

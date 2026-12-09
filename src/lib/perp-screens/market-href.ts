export function perpMarketHref(slug: string): string {
  return `/perps/markets/${encodeURIComponent(slug)}`;
}

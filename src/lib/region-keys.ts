const REGION_KEY_ALIASES: Record<string, string> = { "ap-southeast": "sgp" };

export const canonRegionKey =(r: string) => REGION_KEY_ALIASES[r] ?? r;

export function sameRegion(a: string, b: string): boolean {
  return canonRegionKey(a) === canonRegionKey(b);
}

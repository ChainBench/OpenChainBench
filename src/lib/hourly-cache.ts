import { unstable_cache } from "next/cache";

const HOUR_MS = 3_600_000;

export function hourlyCache<T>(
  load: () => Promise<T>,
  key: string[],
  options: { revalidate: number; tags?: string[] },
): () => Promise<T> {
  return () => {
    const hour = Math.floor(Date.now() / HOUR_MS);
    return unstable_cache(load, [...key, String(hour)], options)();
  };
}

import { unstable_cache } from "next/cache";

const MAX_AGE_IN_PERIODS = 3;

export function boundedCache<T>(
  load: () => Promise<T>,
  key: string[],
  options: { revalidate: number; tags?: string[] },
): () => Promise<T> {
  const stored = unstable_cache(
    async () => ({ loadedAt: Date.now(), value: await load() }),
    key,
    options,
  );
  const maxAgeMs = MAX_AGE_IN_PERIODS * options.revalidate * 1000;
  return async () => {
    const { loadedAt, value } = await stored();
    return Date.now() - loadedAt <= maxAgeMs ? value : load();
  };
}

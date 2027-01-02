export function tierInHash(hash: string): string | null {
  return /(?:^#|[#&])tier=([A-Za-z0-9_-]+)/.exec(hash)?.[1] ?? null;
}

export async function scopeHasNoData(
  url: string,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    const { status } = await fetch(url, { signal });
    return status === 404;
  } catch {
    return false;
  }
}

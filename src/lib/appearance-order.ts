type Standing = { rank: number; totalRanked: number };

export function orderByShownRank<T extends Standing & { benchmark: { title: string } }>(
  appearances: readonly T[],
  offPinStanding: (appearance: T) => Standing | undefined,
): T[] {
  return appearances
    .map((appearance) => ({
      appearance,
      shown:
        (appearance.rank > 0 ? appearance : offPinStanding(appearance)) ??
        { rank: Infinity, totalRanked: appearance.totalRanked },
    }))
    .sort((a, b) => {
      if (a.shown.rank !== b.shown.rank) return a.shown.rank - b.shown.rank;
      if (a.shown.totalRanked !== b.shown.totalRanked) return b.shown.totalRanked - a.shown.totalRanked;
      return a.appearance.benchmark.title.localeCompare(b.appearance.benchmark.title);
    })
    .map(({ appearance }) => appearance);
}

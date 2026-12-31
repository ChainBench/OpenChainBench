import type { ProviderAppearance } from "@/lib/providers";

type Standing = { rank: number; totalRanked: number };

type Measured = Pick<ProviderAppearance, "rank" | "unrankedCohort" | "zeroIsAValue"> & {
  result: Pick<ProviderAppearance["result"], "unrankedLabel" | "availability"> & { ms: { p50: number } };
};

export function hasFigure({ rank, unrankedCohort, zeroIsAValue, result }: Measured): boolean {
  const shownUnranked =
    (unrankedCohort === true || !!result.unrankedLabel) && result.availability !== "unavailable";
  return (rank > 0 || shownUnranked) && (result.ms.p50 !== 0 || zeroIsAValue === true);
}

export function isRankedWithFigure(appearance: Measured): boolean {
  return appearance.rank > 0 && hasFigure(appearance);
}

export function orderByShownRank<T extends Standing & Measured & { benchmark: { title: string } }>(
  appearances: readonly T[],
  offPinStanding: (appearance: T) => Standing | undefined,
): T[] {
  const shownStanding = (appearance: T): Standing => {
    const shown = hasFigure(appearance) ? appearance : offPinStanding(appearance);
    return shown && shown.rank > 0 ? shown : { rank: Infinity, totalRanked: appearance.totalRanked };
  };
  return appearances
    .map((appearance) => ({ appearance, shown: shownStanding(appearance) }))
    .sort((a, b) => {
      if (a.shown.rank !== b.shown.rank) return a.shown.rank - b.shown.rank;
      if (a.shown.totalRanked !== b.shown.totalRanked) return b.shown.totalRanked - a.shown.totalRanked;
      return a.appearance.benchmark.title.localeCompare(b.appearance.benchmark.title);
    })
    .map(({ appearance }) => appearance);
}

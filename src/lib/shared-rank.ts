export function sharedRank<T>(sortedValues: readonly T[], index: number): number {
  return sortedValues.indexOf(sortedValues[index]) + 1;
}

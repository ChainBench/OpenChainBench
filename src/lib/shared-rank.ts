export function sharedRank(sortedValues: readonly number[], index: number): number {
  return sortedValues.indexOf(sortedValues[index]) + 1;
}

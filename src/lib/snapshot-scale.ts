const LOG_SPREAD = 10;
const LOG_FLOOR_MARGIN = 1.4;

export type SnapshotScale = {
  log: boolean;
  min: number;
  max: number;
  project: (value: number) => number;
};

export function snapshotScale(values: readonly number[]): SnapshotScale {
  const min = values.length ? Math.min(...values) : 0;
  const max = values.length ? Math.max(...values) : 1;
  const positive = values.filter((v) => v > 0);
  const smallest = positive.length ? Math.min(...positive) : 0;
  if (min >= 0 && smallest > 0 && max / smallest >= LOG_SPREAD) {
    const floor = Math.log10(smallest / LOG_FLOOR_MARGIN);
    const span = Math.log10(max) - floor;
    return {
      log: true,
      min,
      max,
      project: (v) => (v > 0 ? (Math.log10(v) - floor) / span : 0),
    };
  }
  const range = max - min || 1;
  return { log: false, min, max, project: (v) => (v - min) / range };
}

/**
 * Bucket-mean downsampling for sparkline series. Each kept point is the
 * mean of its bucket, preserving the shape that drove the polyline at
 * full resolution. Shared by the MiniChart renderer (client) and the
 * BenchmarkCardData projection (server) so the hub can ship pre-shrunk
 * series over the RSC wire without changing what the chart draws.
 */
export function downsample(values: (number | null)[], target: number): number[] {
  return downsampleOnGrid(values, target).filter((v): v is number => v != null);
}

export function downsampleOnGrid(values: (number | null)[], target: number): (number | null)[] {
  if (values.length <= target) return values;
  const bucketSize = values.length / target;
  const out: (number | null)[] = [];
  for (let i = 0; i < target; i++) {
    const start = Math.floor(i * bucketSize);
    const end = Math.floor((i + 1) * bucketSize);
    let sum = 0;
    let n = 0;
    for (let j = start; j < end && j < values.length; j++) {
      const v = values[j];
      if (v == null) continue;
      sum += v;
      n++;
    }
    out.push(n > 0 ? sum / n : null);
  }
  return out;
}

/** Max points a 48-px MiniChart sparkline can usefully render. Series
 *  shipped to hub cards are capped to this at the projection boundary. */
export const MINI_CHART_POINTS = 28;

/** Lines a bench card's MiniChart draws, best first. One card drew 104
 *  (an RPC bench with every provider x chain), unreadable at 400 x 48
 *  and ~70 KB of markup on /benchmarks; the legend and the card footer
 *  still count every provider. */
export const MINI_CHART_MAX_LINES = 12;

const SPARKLINE_LEVELS = 10_000;

export function roundForSparkline(
  series: Record<string, number[]>,
): Record<string, number[]> {
  const all = Object.values(series).flat();
  const range = Math.max(...all) - Math.min(...all);
  if (!(range > 0)) return series;
  const decimals = Math.max(
    0,
    Math.ceil(-Math.log10(range / SPARKLINE_LEVELS)),
  );
  return Object.fromEntries(
    Object.entries(series).map(([slug, values]) => [
      slug,
      values.map((v) => Number(v.toFixed(decimals))),
    ]),
  );
}

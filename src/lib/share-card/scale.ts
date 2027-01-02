export type Scale = {
  log: boolean;
  ticks: number[];
  position: (value: number) => number;
};

const LOG_SPREAD = 10;
const LINEAR_TICKS = 4;
const STEPS = [1, 2, 2.5, 5, 10];

function linearTicks(low: number, high: number): number[] {
  const rough = (high - low) / LINEAR_TICKS;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = magnitude * (STEPS.find((s) => s * magnitude >= rough) ?? 10);
  const first = Math.ceil(low / step);
  const last = Math.floor(high / step);
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step);
}

function logTicks(low: number, high: number): number[] {
  const first = Math.ceil(Math.log10(low));
  const last = Math.floor(Math.log10(high));
  return Array.from({ length: last - first + 1 }, (_, i) => 10 ** (first + i));
}

export function valueScale(values: number[]): Scale {
  const low = values.length > 0 ? Math.min(...values) : 0;
  const high = values.length > 0 ? Math.max(...values) : 1;
  if (low > 0 && high / low >= LOG_SPREAD) {
    const from = Math.log10(low);
    const range = Math.log10(high) - from;
    return {
      log: true,
      ticks: logTicks(low, high),
      position: (value) => (Math.log10(value) - from) / range,
    };
  }
  if (high === low) return { log: false, ticks: [low], position: () => 0.5 };
  return {
    log: false,
    ticks: linearTicks(low, high),
    position: (value) => (value - low) / (high - low),
  };
}

export function spreadLabels(wanted: number[], spacing: number, bottom: number): number[] {
  const down = wanted.reduce<number[]>(
    (placed, y) => [...placed, Math.max(y, (placed.at(-1) ?? -Infinity) + spacing)],
    [],
  );
  return down.reduceRight<number[]>(
    (placed, y) => [Math.min(y, (placed[0] ?? bottom + spacing) - spacing), ...placed],
    [],
  );
}

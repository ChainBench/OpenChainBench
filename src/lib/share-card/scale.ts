import { niceTicks } from "@/lib/nice-ticks";
import { snapshotScale } from "@/lib/snapshot-scale";

export type Scale = {
  log: boolean;
  ticks: number[];
  position: (value: number) => number;
};

export type PrintedTick = { value: number; text: string };

const LINEAR_TICKS = 4;

function linearTicks(low: number, high: number): number[] {
  return niceTicks(low, high, LINEAR_TICKS).yTicks.filter(
    (tick) => tick >= low && tick <= high,
  );
}

function logTicks(values: number[]): number[] {
  const positive = values.filter((value) => value > 0);
  const first = Math.ceil(Math.log10(Math.min(...positive)));
  const last = Math.floor(Math.log10(Math.max(...positive)));
  const powers = Array.from(
    { length: last - first + 1 },
    (_, i) => 10 ** (first + i),
  );
  return positive.length < values.length ? [0, ...powers] : powers;
}

export function valueScale(values: number[]): Scale {
  const { log, min, max, project } = snapshotScale(values);
  if (min === max) return { log, ticks: [min], position: () => 0.5 };
  const ticks = log ? logTicks(values) : linearTicks(min, max);
  return { log, ticks, position: project };
}

export function printedTicks(
  ticks: number[],
  print: (value: number) => string,
): PrintedTick[] {
  const printed = ticks
    .map((value) => ({ value, text: print(value) }))
    .reverse();
  return printed.filter(
    ({ text }, at) => printed.findIndex((tick) => tick.text === text) === at,
  );
}

export function spreadLabels(
  wanted: number[],
  spacing: number,
  bottom: number,
): number[] {
  const down = wanted.reduce<number[]>(
    (placed, y) => [
      ...placed,
      Math.max(y, (placed.at(-1) ?? -Infinity) + spacing),
    ],
    [],
  );
  return down.reduceRight<number[]>(
    (placed, y) => [
      Math.min(y, (placed[0] ?? bottom + spacing) - spacing),
      ...placed,
    ],
    [],
  );
}

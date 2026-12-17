const LOG_RANGE = 50;
const EPS = 1e-6;

export type BarProjection = { log: boolean; project: (value: number) => number };

export function barProjection(values: readonly number[]): BarProjection {
	const max = Math.max(...values, 1);
	const min = Math.min(...values.filter((v) => v > 0), max);
	const log = max / Math.max(min, EPS) > LOG_RANGE;
	if (!log) return { log, project: (v) => Math.max(0, v) / max };
	const lo = Math.log10(Math.max(min / 2, EPS));
	const hi = Math.log10(max);
	return {
		log,
		project: (v) =>
			v <= 0 ? 0 : Math.max(0, (Math.log10(v) - lo) / (hi - lo)),
	};
}

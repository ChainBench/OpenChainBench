// niceTicks picks rounded y-axis bounds + tick values so labels read as
// 0%, 25%, 50%, 75%, 100% rather than 18.2%, 36.4%, 54.6%, 72.8%.
export function niceTicks(
  dataMin: number,
  dataMax: number,
  targetCount: number,
): { lo: number; hi: number; yTicks: number[] } {
  if (!Number.isFinite(dataMin) || !Number.isFinite(dataMax)) {
    return { lo: 0, hi: 1, yTicks: [0, 0.25, 0.5, 0.75, 1] };
  }
  if (dataMin === dataMax) {
    const v = dataMin;
    return { lo: v - 1, hi: v + 1, yTicks: [v - 1, v, v + 1] };
  }
  const rawSpan = dataMax - dataMin;
  const rawStep = rawSpan / targetCount;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  // Pick the smallest "nice" step >= raw step. 1, 2, 2.5, 5, 10
  let niceStep: number;
  if (norm <= 1) niceStep = 1;
  else if (norm <= 2) niceStep = 2;
  else if (norm <= 2.5) niceStep = 2.5;
  else if (norm <= 5) niceStep = 5;
  else niceStep = 10;
  niceStep *= mag;
  // Clamp the floor to zero only for non-negative data: latency-style
  // charts shouldn't waste space below zero, but signed series (funding
  // rates) must plot negative values inside the frame, not below the
  // x-axis (observed: Binance/OKX rendered under the axis line).
  const flooredLo = Math.floor(dataMin / niceStep) * niceStep;
  const lo = dataMin >= 0 ? Math.max(0, flooredLo) : flooredLo;
  const hi = Math.ceil(dataMax / niceStep) * niceStep;
  const yTicks: number[] = [];
  for (let v = lo; v <= hi + niceStep / 2; v += niceStep) yTicks.push(v);
  return { lo, hi, yTicks };
}

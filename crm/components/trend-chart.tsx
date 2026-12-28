"use client";

import { useState } from "react";
import { fmtDay, plural } from "@/components/ui";

export type TrendPoint = {
  day: string;
  value: number | null;
  detail?: string;
};
type Dot = { i: number; value: number };

const W = 1000;
const H = 240;
const LEFT = 44;
const RIGHT = 8;
const TOP = 10;
const BOTTOM = 24;
const GRID_LINES = 4;

export function niceMax(v: number): number {
  const raw = Math.max(1, v / GRID_LINES);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 3, 5, 10].find((m) => m * p >= raw && Number.isInteger(m * p)) ?? 10;
  return step * p * GRID_LINES;
}

function unbrokenRuns(points: TrendPoint[]): Dot[][] {
  const runs: Dot[][] = [];
  let run: Dot[] = [];
  for (const [i, { value }] of points.entries()) {
    if (value == null) run = [];
    else {
      if (run.length === 0) runs.push(run);
      run.push({ i, value });
    }
  }
  return runs;
}

export function TrendChart({ points, unit, recentDays }: { points: TrendPoint[]; unit: string; recentDays: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) {
    return (
      <p className="py-16 text-center text-xs" style={{ color: "var(--faint)" }}>
        Two days of data are needed to draw a trend.
      </p>
    );
  }
  const runs = unbrokenRuns(points);
  const drawn = runs.flat();
  const peak = Math.max(0, ...drawn.map((d) => d.value));
  const gaps = points.length - drawn.length;
  const gapNote = gaps > 0 ? `, no value on ${plural(gaps, "day")}` : "";
  const max = niceMax(peak);
  const n = points.length;
  const x = (i: number) => LEFT + (i / (n - 1)) * (W - LEFT - RIGHT);
  const y = (v: number) => TOP + (1 - v / max) * (H - TOP - BOTTOM);
  const shapes = runs.map((run) => {
    const [first, last] = [run[0].i, run[run.length - 1].i];
    const alone = first === last;
    const line = (alone ? [...run, ...run] : run)
      .map((d) => `${x(d.i).toFixed(1)},${y(d.value).toFixed(1)}`)
      .join(" ");
    const area = `${x(first)},${y(0)} ${line} ${x(last)},${y(0)}`;
    return { first, alone, line, area };
  });
  const recentFrom = Math.max(0, n - recentDays);
  const tickEvery = Math.max(1, Math.round(n / 7));
  const hasLabel = (i: number) =>
    i === n - 1 || (i % tickEvery === 0 && n - 1 - i >= tickEvery / 2);
  const middleTick = Math.round(n / 2 / tickEvery) * tickEvery;
  const h = hover == null ? null : points[hover];

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - box.left) / box.width) * W;
    const i = Math.round(((vx - LEFT) / (W - LEFT - RIGHT)) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${unit} per day from ${points[0].day} to ${points[n - 1].day}, peak ${peak}${gapNote}`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {Array.from({ length: GRID_LINES + 1 }, (_, k) => (max / GRID_LINES) * k).map((v) => (
          <line key={v} x1={LEFT} x2={W - RIGHT} y1={y(v)} y2={y(v)} stroke="var(--line)" vectorEffect="non-scaling-stroke" />
        ))}
        {recentDays > 1 && <rect x={x(recentFrom)} y={TOP} width={x(n - 1) - x(recentFrom)} height={H - TOP - BOTTOM} fill="var(--accent)" opacity="0.06" />}
        {shapes.map((s) => (
          <polygon key={s.first} points={s.area} fill="var(--accent)"
            opacity="0.12" />
        ))}
        {shapes.map((s) => (
          <polyline key={s.first} points={s.line} fill="none"
            stroke="var(--accent)" strokeWidth={s.alone ? "6" : "2"}
            strokeLinecap={s.alone ? "round" : undefined}
            vectorEffect="non-scaling-stroke" />
        ))}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={H - BOTTOM} stroke="var(--muted)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="pointer-events-none absolute inset-0 text-[11px]" style={{ color: "var(--faint)" }}>
        {Array.from({ length: GRID_LINES + 1 }, (_, k) => (max / GRID_LINES) * k).map((v) => (
          <span key={v} className="absolute -translate-y-1/2 text-right tabular-nums" style={{ top: y(v), left: 0, width: `${((LEFT - 8) / W) * 100}%` }}>
            {v.toLocaleString("en-US")}
          </span>
        ))}
        {points.map((p, i) =>
          hasLabel(i) ? (
            <span
              key={p.day}
              className={`absolute bottom-0 whitespace-nowrap ${i === n - 1 ? "-translate-x-full" : "-translate-x-1/2"} ${i === 0 || i === n - 1 || i === middleTick ? "" : "max-sm:hidden"}`}
              style={{ left: `${(x(i) / W) * 100}%` }}
            >
              {fmtDay(p.day)}
            </span>
          ) : null,
        )}
        {h && hover != null && (
          <span
            className="absolute rounded-md border px-2.5 py-1.5 text-xs shadow-lg"
            style={{
              top: Math.max(0, y(h.value ?? 0) - 70),
              left: `${(x(hover) / W) * 100}%`,
              transform: hover > n / 2 ? "translateX(calc(-100% - 10px))" : "translateX(10px)",
              background: "var(--panel-2)",
              borderColor: "var(--line)",
              color: "var(--ink)",
              whiteSpace: "nowrap",
            }}
          >
            <span className="block" style={{ color: "var(--muted)" }}>
              {fmtDay(h.day, { weekday: true })}
            </span>
            {h.value == null ? (
              "No value"
            ) : (
              <>
                <b className="tabular-nums">{h.value.toLocaleString("en-US")}</b> {unit}
              </>
            )}
            {h.detail && (
              <span className="block" style={{ color: "var(--muted)" }}>
                {h.detail}
              </span>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

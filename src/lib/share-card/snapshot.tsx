import { fmtUnit } from "@/lib/format";
import { measuredRows } from "@/lib/citation";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import { readBoard, showing, type Board } from "./board";
import { MONO } from "./fonts";
import { CardFrame, boardHeading, bodyHeight, type CardInput } from "./frame";
import { ProviderName, providerNameWidth } from "./provider-name";
import { spreadLabels, valueScale } from "./scale";
import { clamp, monoWidth } from "./text";
import { CONTENT_WIDTH, type CardLook } from "./theme";

const MAX_SERIES = 12;
const LABEL_SPACING = 42;
const LABEL_FONT = { min: 16, max: 22 };
const LABEL_GAP = 24;
const LONGEST_NAME = 230;
const TICK_FONT = 18;
const TICK_GAP = 16;
const MARGIN_Y = 14;
const DOT_RADIUS = 7;

type Point = { at: number; value: number };
type Series = { row: ProviderResult; points: Point[] };

function readSeries(input: CardInput, rows: ProviderResult[]): Series[] {
  const { series24h } = input.benchmark.extras;
  const zeroMeasured = rows.some((r) => r.ms.p50 === 0);
  return rows
    .map((row) => ({
      row,
      points: (series24h[row.slug] ?? []).flatMap((value, at) =>
        value == null || (value === 0 && !zeroMeasured) ? [] : [{ at, value }],
      ),
    }))
    .filter(({ points }) => points.length > 1);
}

function chartLayout(input: CardInput, series: Series[], height: number) {
  const { unit } = input.benchmark;
  const scale = valueScale(series.flatMap((s) => s.points.map((p) => p.value)));
  const spacing = Math.min(LABEL_SPACING, height / Math.max(1, series.length));
  const fontSize = clamp(Math.round(spacing * 0.52), LABEL_FONT.min, LABEL_FONT.max);
  const widest = (widths: number[]) => Math.ceil(Math.max(0, ...widths));
  const nameWidth = Math.min(
    LONGEST_NAME,
    widest(series.map((s) => providerNameWidth(s.row.name, fontSize))),
  );
  const valueWidth = widest(
    series.map((s) => monoWidth(fmtUnit(s.row.ms.p50, unit), fontSize * 0.9)),
  );
  const left =
    TICK_GAP + widest(scale.ticks.map((t) => monoWidth(fmtUnit(t, unit), TICK_FONT)));
  const right = CONTENT_WIDTH - LABEL_GAP - nameWidth - TICK_GAP - valueWidth;
  const last = Math.max(1, ...series.map((s) => s.points[s.points.length - 1].at));
  return {
    scale,
    spacing,
    fontSize,
    nameWidth,
    left,
    right,
    x: (at: number) => left + DOT_RADIUS + ((right - left - 2 * DOT_RADIUS) * at) / last,
    y: (value: number) => MARGIN_Y + (height - 2 * MARGIN_Y) * (1 - scale.position(value)),
  };
}

type Plot = {
  series: Series[];
  chart: ReturnType<typeof chartLayout>;
  height: number;
  board: Board;
  look: CardLook;
};

const endOf = ({ points }: Series) => points[points.length - 1];

function Lines({ series, chart, height, board, look: { theme, scaled } }: Plot) {
  const colorOf = (s: Series) => (board.leads(s.row.slug) ? theme.accent : theme.line);
  const leadersLast = [...series].reverse().sort(
    (a, b) => Number(board.leads(a.row.slug)) - Number(board.leads(b.row.slug)),
  );
  return (
    <svg
      viewBox={`0 0 ${chart.right} ${height}`}
      style={scaled({ width: chart.right, height })}
    >
      {chart.scale.ticks.map((tick) => (
        <line
          key={tick}
          x1={chart.left}
          x2={chart.right}
          y1={chart.y(tick)}
          y2={chart.y(tick)}
          stroke={theme.rule}
          strokeWidth={1}
        />
      ))}
      {leadersLast.map((s) => (
        <g key={s.row.slug}>
          <polyline
            fill="none"
            stroke={colorOf(s)}
            strokeWidth={board.leads(s.row.slug) ? 5 : 3}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={s.points
              .map((p) => `${chart.x(p.at).toFixed(1)},${chart.y(p.value).toFixed(1)}`)
              .join(" ")}
          />
          <circle
            cx={chart.x(endOf(s).at)}
            cy={chart.y(endOf(s).value)}
            r={DOT_RADIUS}
            fill={colorOf(s)}
            stroke={theme.paper}
            strokeWidth={2}
          />
        </g>
      ))}
    </svg>
  );
}

function Labels({ series, chart, height, board, unit, look }: Plot & { unit: Benchmark["unit"] }) {
  const { theme, scaled } = look;
  const byEnd = [...series].sort((a, b) => chart.y(endOf(a).value) - chart.y(endOf(b).value));
  const labelAt = spreadLabels(
    byEnd.map((s) => chart.y(endOf(s).value)),
    chart.spacing,
    height - chart.spacing / 2,
  );
  return (
    <div style={{ display: "flex", position: "absolute", left: 0, top: 0 }}>
      {byEnd.map(({ row }, i) => (
        <div
          key={row.slug}
          style={scaled({
            display: "flex",
            position: "absolute",
            alignItems: "center",
            left: chart.right + LABEL_GAP,
            top: labelAt[i] - chart.spacing / 2,
            height: chart.spacing,
          })}
        >
          <ProviderName
            slug={row.slug}
            name={row.name}
            fontSize={chart.fontSize}
            width={chart.nameWidth}
            look={look}
          />
          <div
            style={scaled({
              display: "flex",
              marginLeft: TICK_GAP,
              fontFamily: MONO,
              fontWeight: 600,
              fontSize: chart.fontSize * 0.9,
              color: board.leads(row.slug) ? theme.accent : theme.soft,
              whiteSpace: "nowrap",
            })}
          >
            {fmtUnit(row.ms.p50, unit)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function snapshotCard(input: CardInput, selected: ReadonlySet<string> | null) {
  const { benchmark, look } = input;
  const { theme, size, scaled } = look;
  const board = readBoard(benchmark);
  const listed = new Set(board.rows.map((r) => r.slug));
  const rows = [...board.rows, ...measuredRows(benchmark).filter((r) => !listed.has(r.slug))];
  const picked = selected ? rows.filter((r) => selected.has(r.slug)) : rows;
  const plotted = readSeries(input, picked.length > 0 ? picked : rows);
  const series = plotted.slice(0, MAX_SERIES);
  const { log } = valueScale(series.flatMap((s) => s.points.map((p) => p.value)));
  const heading = boardHeading(
    input,
    series.map((s) => s.row.slug),
    [showing(benchmark, series.length, plotted.length), log ? "log scale" : null],
  );
  const height = bodyHeight(size, heading);
  const chart = chartLayout(input, series, height);
  const plot = { series, chart, height, board, look };
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", position: "relative", width: CONTENT_WIDTH, height })}>
        <Lines {...plot} />
        {chart.scale.ticks.map((tick) => (
          <div
            key={tick}
            style={scaled({
              display: "flex",
              position: "absolute",
              left: 0,
              top: chart.y(tick) - TICK_FONT * 0.7,
              fontFamily: MONO,
              fontWeight: 600,
              fontSize: TICK_FONT,
              lineHeight: 1.4,
              color: theme.mute,
            })}
          >
            {fmtUnit(tick, benchmark.unit)}
          </div>
        ))}
        <Labels {...plot} unit={benchmark.unit} />
      </div>
    </CardFrame>
  );
}

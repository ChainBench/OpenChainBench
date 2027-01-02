import { measuredRows } from "@/lib/citation";
import { fmtUnit } from "@/lib/format";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import { readBoard, showing, type Board } from "./board";
import { CAPTION, Caption, UnrankedCaption } from "./caption";
import { MONO_TEXT } from "./fonts";
import {
  CardFrame,
  EmptyCard,
  boardHeading,
  bodyHeight,
  type CardInput,
} from "./frame";
import { SNAPSHOT_LINES } from "./limits";
import { ProviderName, providerNameWidth } from "./provider-name";
import { printedTicks, spreadLabels, valueScale, type Scale } from "./scale";
import { clamp, monoWidth, widest } from "./text";
import { CONTENT_WIDTH, type CardLook } from "./theme";

const LABEL_SPACING = 42;
const LABEL_FONT = { min: 16, max: 22 };
const LABEL_GAP = 24;
const LONGEST_NAME = 230;
const TICK_FONT = 18;
const TICK_GAP = 16;
const TICK_SPACING = 24;
const MARGIN_Y = 14;
const DOT_RADIUS = 7;
const DASHES = "12 10";

type Point = { at: number; value: number };
type Series = { row: ProviderResult; points: Point[] };

const endOf = ({ points }: Series) => points[points.length - 1];

const scaleOf = (series: Series[]) =>
  valueScale(series.flatMap((s) => s.points.map((p) => p.value)));

function readSeries(b: Benchmark, rows: ProviderResult[]): Series[] {
  const { series24h } = b.extras;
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

function labelSizes(series: Series[], unit: Benchmark["unit"], height: number) {
  const spacing = Math.min(LABEL_SPACING, height / series.length);
  const fontSize = clamp(
    Math.round(spacing * 0.52),
    LABEL_FONT.min,
    LABEL_FONT.max,
  );
  const nameWidth = Math.min(
    LONGEST_NAME,
    widest(series.map((s) => providerNameWidth(s.row.name, fontSize))),
  );
  const valueWidth = widest(
    series.map((s) => monoWidth(fmtUnit(s.row.ms.p50, unit), fontSize * 0.9)),
  );
  return { spacing, fontSize, nameWidth, valueWidth };
}

function chartLayout(
  series: Series[],
  scale: Scale,
  unit: Benchmark["unit"],
  height: number,
) {
  const sizes = labelSizes(series, unit, height);
  const y = (value: number) =>
    MARGIN_Y + (height - 2 * MARGIN_Y) * (1 - scale.position(value));
  const printed = printedTicks(scale.ticks, (tick) => fmtUnit(tick, unit));
  const lowest = printed.at(-1);
  const ticks = printed.filter(
    (tick) =>
      tick === lowest ||
      !lowest ||
      y(lowest.value) - y(tick.value) >= TICK_SPACING,
  );
  const left =
    TICK_GAP + widest(ticks.map((t) => monoWidth(t.text, TICK_FONT)));
  const right =
    CONTENT_WIDTH - LABEL_GAP - sizes.nameWidth - TICK_GAP - sizes.valueWidth;
  const last = Math.max(1, ...series.map((s) => endOf(s).at));
  const room = right - left - 2 * DOT_RADIUS;
  const byEnd = [...series].sort(
    (a, b) => y(endOf(a).value) - y(endOf(b).value),
  );
  const labelAt = spreadLabels(
    byEnd.map((s) => y(endOf(s).value)),
    sizes.spacing,
    height - sizes.spacing / 2,
  );
  return {
    ...sizes,
    ticks,
    left,
    right,
    labels: byEnd.map((s, at) => ({ series: s, y: labelAt[at] })),
    x: (at: number) => left + DOT_RADIUS + (room * at) / last,
    y,
  };
}

type Plot = {
  chart: ReturnType<typeof chartLayout>;
  height: number;
  board: Board;
  look: CardLook;
};

function seriesLine(
  series: Series,
  labelY: number,
  { chart, board, look: { theme } }: Plot,
) {
  const { slug } = series.row;
  const leads = board.leads(slug);
  const color = leads ? theme.accent : theme.line;
  const end = { x: chart.x(endOf(series).at), y: chart.y(endOf(series).value) };
  const elbow = chart.right + LABEL_GAP * 0.25;
  const labelX = chart.right + LABEL_GAP * 0.8;
  return (
    <g key={slug}>
      <polyline
        fill="none"
        stroke={color}
        strokeWidth={leads ? 5 : 3}
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeDasharray={board.rankOf(slug) === null ? DASHES : undefined}
        points={series.points
          .map(
            (p) => `${chart.x(p.at).toFixed(1)},${chart.y(p.value).toFixed(1)}`,
          )
          .join(" ")}
      />
      {Math.abs(labelY - end.y) > DOT_RADIUS && (
        <polyline
          fill="none"
          stroke={color}
          strokeWidth={1}
          points={`${end.x},${end.y} ${elbow},${end.y} ${labelX},${labelY}`}
        />
      )}
      <circle
        cx={end.x}
        cy={end.y}
        r={DOT_RADIUS}
        fill={color}
        stroke={theme.paper}
        strokeWidth={2}
      />
    </g>
  );
}

function SeriesLines(plot: Plot) {
  const { chart, height, board, look } = plot;
  const width = chart.right + LABEL_GAP;
  const leadersLast = [...chart.labels]
    .reverse()
    .sort(
      (a, b) =>
        Number(board.leads(a.series.row.slug)) -
        Number(board.leads(b.series.row.slug)),
    );
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={look.scaled({ width, height })}
    >
      {chart.ticks.map(({ value }) => (
        <line
          key={value}
          x1={chart.left}
          x2={chart.right}
          y1={chart.y(value)}
          y2={chart.y(value)}
          stroke={look.theme.rule}
          strokeWidth={1}
        />
      ))}
      {leadersLast.map(({ series, y }) => seriesLine(series, y, plot))}
    </svg>
  );
}

const OVERLAY = {
  display: "flex",
  position: "absolute",
  left: 0,
  top: 0,
} as const;

function TickLabels({ chart, look: { theme, scaled } }: Plot) {
  const ticks = chart.ticks.map(({ value, text }) => (
    <div
      key={value}
      style={scaled({
        display: "flex",
        position: "absolute",
        left: 0,
        top: chart.y(value) - TICK_FONT * 0.7,
        ...MONO_TEXT,
        fontSize: TICK_FONT,
        lineHeight: 1.4,
        color: theme.mute,
      })}
    >
      {text}
    </div>
  ));
  return <div style={OVERLAY}>{ticks}</div>;
}

function SeriesLabels({
  chart,
  board,
  unit,
  look,
}: Plot & { unit: Benchmark["unit"] }) {
  const { theme, scaled } = look;
  const labels = chart.labels.map(({ series: { row }, y }) => (
    <div
      key={row.slug}
      style={scaled({
        display: "flex",
        position: "absolute",
        alignItems: "center",
        left: chart.right + LABEL_GAP,
        top: y - chart.spacing / 2,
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
          justifyContent: "flex-end",
          width: chart.valueWidth,
          marginLeft: TICK_GAP,
          ...MONO_TEXT,
          fontSize: chart.fontSize * 0.9,
          color: board.leads(row.slug) ? theme.accent : theme.soft,
          whiteSpace: "nowrap",
        })}
      >
        {fmtUnit(row.ms.p50, unit)}
      </div>
    </div>
  ));
  return <div style={OVERLAY}>{labels}</div>;
}

function plottedRows(
  b: Benchmark,
  board: Board,
  selected: ReadonlySet<string> | null,
) {
  const listed = new Set(board.rows.map((r) => r.slug));
  const rows = [
    ...board.rows,
    ...measuredRows(b).filter((r) => !listed.has(r.slug)),
  ];
  const picked = rows.filter((r) => selected?.has(r.slug));
  return picked.length > 0
    ? { rows: picked, picked: true }
    : { rows, picked: false };
}

export function snapshotCard(
  input: CardInput,
  selected: ReadonlySet<string> | null,
) {
  const { benchmark, look, figureKind } = input;
  const { unit } = benchmark;
  const board = readBoard(benchmark);
  const { rows, picked } = plottedRows(benchmark, board, selected);
  const series = readSeries(benchmark, rows).slice(0, SNAPSHOT_LINES);
  const shown = series.map((s) => s.row);
  const scale = scaleOf(series);
  const heading = boardHeading(
    input,
    shown.map((r) => r.slug),
    [showing(benchmark, board, shown, picked), scale.log ? "log scale" : null],
  );
  if (series.length === 0) return <EmptyCard input={input} heading={heading} />;
  const unranked = shown.filter((r) => board.rankOf(r.slug) === null);
  const captions = [figureKind, unranked[0]].filter(Boolean).length;
  const height = bodyHeight(look.size, heading) - captions * CAPTION.height;
  const chart = chartLayout(series, scale, unit, height);
  const plot = { chart, height, board, look };
  return (
    <CardFrame input={input} heading={heading}>
      {figureKind && <Caption text={figureKind} side="right" look={look} />}
      <div
        style={look.scaled({
          display: "flex",
          position: "relative",
          width: CONTENT_WIDTH,
          height,
        })}
      >
        <SeriesLines {...plot} />
        <TickLabels {...plot} />
        <SeriesLabels {...plot} unit={unit} />
      </div>
      {unranked.length > 0 && (
        <UnrankedCaption rows={unranked} mark="– –" look={look} />
      )}
    </CardFrame>
  );
}

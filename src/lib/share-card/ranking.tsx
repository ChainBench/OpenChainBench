import { fmtUnit } from "@/lib/format";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import {
  SHORTEST_BAR,
  barSpans,
  readBoard,
  showing,
  tailColumn,
  type Board,
} from "./board";
import { CAPTION, Caption, UnrankedCaption } from "./caption";
import { MONO_TEXT } from "./fonts";
import {
  CardFrame,
  EmptyCard,
  boardHeading,
  bodyHeight,
  type CardInput,
} from "./frame";
import { RANKING_ROWS } from "./limits";
import { ProviderName, providerNameWidth } from "./provider-name";
import { clamp, monoWidth, textWidth, widest } from "./text";
import { CONTENT_WIDTH, type CardLook } from "./theme";

const ROW_HEIGHT = 70;
const NAME_WIDTH = { min: 200, max: 440 };
const COLUMN_GAP = 24;
const VALUE_GAP = 16;

function rankingLayout(rows: ProviderResult[], b: Benchmark, height: number) {
  const tail = tailColumn(b);
  const rowHeight = Math.min(ROW_HEIGHT, Math.floor(height / rows.length));
  const fontSize = clamp(Math.round(rowHeight * 0.49), 17, 27);
  const nameWidth = clamp(
    widest(rows.map((r) => providerNameWidth(r.name, fontSize))),
    NAME_WIDTH.min,
    NAME_WIDTH.max,
  );
  const valueWidth = widest(
    rows.map((r) => monoWidth(fmtUnit(r.ms.p50, b.unit), fontSize)),
  );
  const tailWidth = tail
    ? COLUMN_GAP +
      widest([
        textWidth(tail.label, CAPTION.fontSize),
        ...rows.map((r) => monoWidth(tail.value(r), fontSize * 0.8)),
      ])
    : 0;
  return {
    tail,
    rowHeight,
    fontSize,
    nameWidth,
    spans: barSpans(rows.map((r) => r.ms.p50)),
    barHeight: Math.min(34, Math.round(rowHeight * 0.53)),
    barRoom:
      CONTENT_WIDTH -
      nameWidth -
      COLUMN_GAP -
      VALUE_GAP -
      valueWidth -
      tailWidth,
  };
}

type RowProps = {
  row: ProviderResult;
  span: ReturnType<typeof barSpans>[number];
  layout: ReturnType<typeof rankingLayout>;
  board: Board;
  unit: Benchmark["unit"];
  look: CardLook;
};

function RankingRow({ row, span, layout, board, unit, look }: RowProps) {
  const { theme, scaled } = look;
  const { tail, fontSize, barRoom } = layout;
  return (
    <div
      style={scaled({
        display: "flex",
        alignItems: "center",
        height: layout.rowHeight,
      })}
    >
      <ProviderName
        slug={row.slug}
        name={row.name}
        fontSize={fontSize}
        width={layout.nameWidth}
        look={look}
      />
      <div
        style={scaled({
          display: "flex",
          flexShrink: 0,
          width: Math.max(SHORTEST_BAR, span.length * barRoom),
          height: layout.barHeight,
          marginLeft: COLUMN_GAP + span.start * barRoom,
          background: board.leads(row.slug) ? theme.accent : theme.bar,
          borderRadius: span.reversed ? "5px 0 0 5px" : "0 5px 5px 0",
        })}
      />
      <div
        style={scaled({
          display: "flex",
          flexGrow: 1,
          marginLeft: VALUE_GAP,
          ...MONO_TEXT,
          fontSize,
          whiteSpace: "nowrap",
        })}
      >
        {fmtUnit(row.ms.p50, unit)}
      </div>
      {tail && (
        <div
          style={scaled({
            display: "flex",
            flexShrink: 0,
            ...MONO_TEXT,
            fontSize: fontSize * 0.8,
            color: theme.mute,
            whiteSpace: "nowrap",
          })}
        >
          {tail.value(row)}
        </div>
      )}
    </div>
  );
}

export function rankingCard(input: CardInput) {
  const { benchmark, look } = input;
  const board = readBoard(benchmark);
  const rows = board.rows.slice(0, RANKING_ROWS);
  const unranked = rows.filter((r) => board.rankOf(r.slug) === null);
  const heading = boardHeading(
    input,
    rows.map((r) => r.slug),
    [showing(benchmark, board, rows)],
  );
  if (rows.length === 0) return <EmptyCard input={input} heading={heading} />;
  const captions = [tailColumn(benchmark), unranked[0]].filter(Boolean).length;
  const layout = rankingLayout(
    rows,
    benchmark,
    bodyHeight(look.size, heading) - captions * CAPTION.height,
  );
  const drawn = rows.map((row, at) => (
    <RankingRow
      key={row.slug}
      row={row}
      span={layout.spans[at]}
      layout={layout}
      board={board}
      unit={benchmark.unit}
      look={look}
    />
  ));
  const rankedCount = rows.length - unranked.length;
  return (
    <CardFrame input={input} heading={heading}>
      {layout.tail && (
        <Caption text={layout.tail.label} side="right" look={look} />
      )}
      {drawn.slice(0, rankedCount)}
      {unranked.length > 0 && <UnrankedCaption rows={unranked} look={look} />}
      {drawn.slice(rankedCount)}
    </CardFrame>
  );
}

import { fmtUnit } from "@/lib/format";
import { barSpans, readBoard, showing, tailColumn, type Board } from "./board";
import { MONO } from "./fonts";
import { CardFrame, boardHeading, bodyHeight, type CardInput } from "./frame";
import { ProviderName, providerNameWidth } from "./provider-name";
import { clamp, monoWidth, textWidth } from "./text";
import { CONTENT_WIDTH } from "./theme";

const MAX_ROWS = 10;
const ROW_HEIGHT = 70;
const TAIL_HEADER_HEIGHT = 30;
const TAIL_HEADER_FONT = 18;
const NAME_WIDTH = { min: 200, max: 440 };
const COLUMN_GAP = 24;
const VALUE_GAP = 16;
const SHORTEST_BAR = 3;

function columns(board: Board["rows"], input: CardInput, height: number) {
  const { benchmark } = input;
  const tail = tailColumn(benchmark);
  const available = height - (tail ? TAIL_HEADER_HEIGHT : 0);
  const rowHeight = Math.min(ROW_HEIGHT, Math.floor(available / Math.max(1, board.length)));
  const fontSize = clamp(Math.round(rowHeight * 0.49), 17, 27);
  const widest = (widths: number[]) => Math.ceil(Math.max(0, ...widths));
  const nameWidth = clamp(
    widest(board.map((r) => providerNameWidth(r.name, fontSize))),
    NAME_WIDTH.min,
    NAME_WIDTH.max,
  );
  const valueWidth = widest(
    board.map((r) => monoWidth(fmtUnit(r.ms.p50, benchmark.unit), fontSize)),
  );
  const tailWidth = tail
    ? COLUMN_GAP +
      widest([
        textWidth(tail.label, TAIL_HEADER_FONT),
        ...board.map((r) => monoWidth(tail.value(r), fontSize * 0.8)),
      ])
    : 0;
  return {
    tail,
    rowHeight,
    fontSize,
    nameWidth,
    tailWidth,
    barHeight: Math.min(34, Math.round(rowHeight * 0.53)),
    barRoom: CONTENT_WIDTH - nameWidth - COLUMN_GAP - VALUE_GAP - valueWidth - tailWidth,
  };
}

export function rankingCard(input: CardInput) {
  const { benchmark, look } = input;
  const { theme, scaled } = look;
  const board = readBoard(benchmark);
  const rows = board.rows.slice(0, MAX_ROWS);
  const heading = boardHeading(
    input,
    rows.map((r) => r.slug),
    [showing(benchmark, rows.length, board.rows.length)],
  );
  const layout = columns(rows, input, bodyHeight(look.size, heading));
  const { tail, fontSize, rowHeight, barRoom } = layout;
  const spans = barSpans(rows.map((r) => r.ms.p50));
  return (
    <CardFrame input={input} heading={heading}>
      {tail && (
        <div
          style={scaled({
            display: "flex",
            justifyContent: "flex-end",
            height: TAIL_HEADER_HEIGHT,
            fontSize: TAIL_HEADER_FONT,
            color: theme.mute,
            whiteSpace: "nowrap",
          })}
        >
          {tail.label}
        </div>
      )}
      {rows.map((row, i) => (
        <div key={row.slug} style={scaled({ display: "flex", alignItems: "center", height: rowHeight })}>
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
              width: Math.max(SHORTEST_BAR, spans[i].length * barRoom),
              height: layout.barHeight,
              marginLeft: COLUMN_GAP + spans[i].start * barRoom,
              background: board.leads(row.slug) ? theme.accent : theme.bar,
              borderRadius: spans[i].reversed ? "5px 0 0 5px" : "0 5px 5px 0",
            })}
          />
          <div
            style={scaled({
              display: "flex",
              flexGrow: 1,
              marginLeft: VALUE_GAP,
              fontFamily: MONO,
              fontWeight: 600,
              fontSize,
              whiteSpace: "nowrap",
            })}
          >
            {fmtUnit(row.ms.p50, benchmark.unit)}
          </div>
          {tail && (
            <div
              style={scaled({
                display: "flex",
                flexShrink: 0,
                fontFamily: MONO,
                fontWeight: 600,
                fontSize: fontSize * 0.8,
                color: theme.mute,
                whiteSpace: "nowrap",
              })}
            >
              {tail.value(row)}
            </div>
          )}
        </div>
      ))}
    </CardFrame>
  );
}

import { fmtUnit } from "@/lib/format";
import type { ProviderResult } from "@/types/benchmark";
import { readBoard, showing, type Board } from "./board";
import { MONO } from "./fonts";
import { CardFrame, boardHeading, bodyHeight, type CardInput } from "./frame";
import { ProviderName } from "./provider-name";
import { clamp, monoWidth } from "./text";
import { CONTENT_WIDTH } from "./theme";

const MAX_ROWS = 20;
const ROWS_PER_COLUMN = 10;
const SINGLE_COLUMN_ROWS = 7;
const COLUMN_GAP = 72;
const ROW_HEIGHT = 64;
const RANK_WIDTH = 56;
const VALUE_GAP = 16;

function LeaderboardRow({
  row,
  board,
  input,
  width,
  height,
}: {
  row: ProviderResult;
  board: Board;
  input: CardInput;
  width: number;
  height: number;
}) {
  const { benchmark, look } = input;
  const { theme, scaled } = look;
  const fontSize = clamp(Math.round(height * 0.48), 17, 28);
  const value = fmtUnit(row.ms.p50, benchmark.unit);
  const leads = board.leads(row.slug);
  const nameWidth = width - RANK_WIDTH - VALUE_GAP - Math.ceil(monoWidth(value, fontSize));
  return (
    <div
      style={scaled({
        display: "flex",
        alignItems: "center",
        width,
        height,
        borderBottom: `1px solid ${theme.rule}`,
      })}
    >
      <div
        style={scaled({
          display: "flex",
          width: RANK_WIDTH,
          fontFamily: MONO,
          fontWeight: 600,
          fontSize: fontSize * 0.8,
          color: leads ? theme.accent : theme.mute,
        })}
      >
        {board.rankOf(row.slug) ?? "–"}
      </div>
      <ProviderName
        slug={row.slug}
        name={row.name}
        fontSize={fontSize}
        width={nameWidth}
        look={look}
      />
      <div
        style={scaled({
          display: "flex",
          flexGrow: 1,
          justifyContent: "flex-end",
          fontFamily: MONO,
          fontWeight: 600,
          fontSize,
          color: leads ? theme.accent : theme.ink,
          whiteSpace: "nowrap",
        })}
      >
        {value}
      </div>
    </div>
  );
}

export function leaderboardCard(input: CardInput) {
  const { benchmark, look } = input;
  const { size, scaled } = look;
  const board = readBoard(benchmark);
  const rows = board.rows.slice(0, MAX_ROWS);
  const perColumn =
    rows.length <= SINGLE_COLUMN_ROWS
      ? rows.length
      : Math.min(ROWS_PER_COLUMN, Math.ceil(rows.length / 2));
  const columns =
    rows.length <= SINGLE_COLUMN_ROWS
      ? [rows]
      : [rows.slice(0, perColumn), rows.slice(perColumn)];
  const heading = boardHeading(
    input,
    rows.map((r) => r.slug),
    [showing(benchmark, rows.length, board.rows.length)],
  );
  const height = Math.min(
    ROW_HEIGHT,
    Math.floor(bodyHeight(size, heading) / Math.max(1, perColumn)),
  );
  const width = (CONTENT_WIDTH - COLUMN_GAP * (columns.length - 1)) / columns.length;
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", gap: COLUMN_GAP })}>
        {columns.map((column, at) => (
          <div key={at} style={scaled({ display: "flex", flexDirection: "column", width })}>
            {column.map((row) => (
              <LeaderboardRow
                key={row.slug}
                row={row}
                board={board}
                input={input}
                width={width}
                height={height}
              />
            ))}
          </div>
        ))}
      </div>
    </CardFrame>
  );
}

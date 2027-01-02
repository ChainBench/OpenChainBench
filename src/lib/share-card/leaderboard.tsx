import { fmtUnit } from "@/lib/format";
import type { ProviderResult } from "@/types/benchmark";
import { readBoard, showing, type Board } from "./board";
import { CAPTION, UnrankedCaption } from "./caption";
import { MONO_TEXT } from "./fonts";
import {
  CardFrame,
  EmptyCard,
  boardHeading,
  bodyHeight,
  type CardInput,
} from "./frame";
import { LEADERBOARD_ROWS } from "./limits";
import { ProviderName } from "./provider-name";
import { clamp, monoWidth } from "./text";
import { CONTENT_WIDTH } from "./theme";

const UNRANKED = "–";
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
  const nameWidth =
    width - RANK_WIDTH - VALUE_GAP - Math.ceil(monoWidth(value, fontSize));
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
          ...MONO_TEXT,
          fontSize: fontSize * 0.8,
          color: leads ? theme.accent : theme.mute,
        })}
      >
        {board.rankOf(row.slug) ?? UNRANKED}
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
          ...MONO_TEXT,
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

function splitColumns(rows: ProviderResult[]): ProviderResult[][] {
  if (rows.length <= SINGLE_COLUMN_ROWS) return [rows];
  const perColumn = Math.min(ROWS_PER_COLUMN, Math.ceil(rows.length / 2));
  return [rows.slice(0, perColumn), rows.slice(perColumn)];
}

export function leaderboardCard(input: CardInput) {
  const { benchmark, look } = input;
  const { size, scaled } = look;
  const board = readBoard(benchmark);
  const rows = board.rows.slice(0, LEADERBOARD_ROWS);
  const unranked = rows.filter((r) => board.rankOf(r.slug) === null);
  const heading = boardHeading(
    input,
    rows.map((r) => r.slug),
    [showing(benchmark, board, rows)],
  );
  if (rows.length === 0) return <EmptyCard input={input} heading={heading} />;
  const columns = splitColumns(rows);
  const room =
    bodyHeight(size, heading) - (unranked.length > 0 ? CAPTION.height : 0);
  const height = Math.min(ROW_HEIGHT, Math.floor(room / columns[0].length));
  const width =
    (CONTENT_WIDTH - COLUMN_GAP * (columns.length - 1)) / columns.length;
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", gap: COLUMN_GAP })}>
        {columns.map((column, at) => (
          <div
            key={at}
            style={scaled({ display: "flex", flexDirection: "column", width })}
          >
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
      {unranked.length > 0 && (
        <UnrankedCaption rows={unranked} mark={UNRANKED} look={look} />
      )}
    </CardFrame>
  );
}

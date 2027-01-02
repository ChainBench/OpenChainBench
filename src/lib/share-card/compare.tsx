import { fmtUnit } from "@/lib/format";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import { figureKind, rankText, readBoard, tailColumn, type Board } from "./board";
import { DISPLAY } from "./fonts";
import { CardFrame, contextLine, type CardHeading, type CardInput } from "./frame";
import { headlineCard } from "./headline";
import { ProviderName } from "./provider-name";
import { fittedFontSize } from "./text";
import { CONTENT_WIDTH } from "./theme";

const PANE_GAP = 80;
const PANE_WIDTH = (CONTENT_WIDTH - PANE_GAP) / 2;
const RANK_WIDTH = 190;
const LARGEST_FIGURE = 170;
const SHORTEST_BAR = 3;

export function ratioText(first: number, second: number): string | null {
  if (first <= 0 || second <= 0) return null;
  const ratio = Math.max(first, second) / Math.min(first, second);
  const digits = ratio < 2 ? 2 : ratio < 10 ? 1 : 0;
  const text = Number(ratio.toFixed(digits)).toLocaleString("en-US");
  return text === "1" ? null : `${text}×`;
}

function duelTitle(
  b: Benchmark,
  board: Board,
  one: ProviderResult,
  two: ProviderResult,
): Pick<CardHeading, "title" | "figure"> {
  const shown = (r: ProviderResult) => fmtUnit(r.ms.p50, b.unit);
  if (board.rankOf(one.slug) === null || board.rankOf(two.slug) === null) {
    return { title: `${one.name} vs ${two.name}`, figure: null };
  }
  if (shown(one) === shown(two)) {
    return { title: `${one.name} and ${two.name} are tied at ${shown(one)}`, figure: shown(one) };
  }
  const oneLeads = b.higherIsBetter ? one.ms.p50 > two.ms.p50 : one.ms.p50 < two.ms.p50;
  const [ahead, behind] = oneLeads ? [one, two] : [two, one];
  const gap =
    ratioText(one.ms.p50, two.ms.p50) ?? fmtUnit(Math.abs(one.ms.p50 - two.ms.p50), b.unit);
  return { title: `${ahead.name} leads ${behind.name} by ${gap}`, figure: gap };
}

function Pane({
  row,
  barShare,
  ahead,
  board,
  input,
}: {
  row: ProviderResult;
  barShare: number;
  ahead: boolean;
  board: Board;
  input: CardInput;
}) {
  const { benchmark, look } = input;
  const { theme, scaled } = look;
  const figure = fmtUnit(row.ms.p50, benchmark.unit);
  const tail = tailColumn(benchmark);
  const samples = row.sampleSize
    ? `${Math.round(row.sampleSize).toLocaleString("en-US")} samples`
    : null;
  return (
    <div style={scaled({ display: "flex", flexDirection: "column", width: PANE_WIDTH })}>
      <div style={scaled({ display: "flex", alignItems: "center", justifyContent: "space-between" })}>
        <ProviderName
          slug={row.slug}
          name={row.name}
          fontSize={38}
          width={PANE_WIDTH - RANK_WIDTH}
          look={look}
        />
        <div style={scaled({ display: "flex", fontSize: 26, color: theme.mute, whiteSpace: "nowrap" })}>
          {rankText(board, row)}
        </div>
      </div>
      <div
        style={scaled({
          display: "flex",
          marginTop: 12,
          fontFamily: DISPLAY,
          fontWeight: 700,
          fontSize: fittedFontSize(figure, LARGEST_FIGURE, PANE_WIDTH),
          lineHeight: 1.15,
          letterSpacing: "-0.04em",
          color: ahead ? theme.accent : theme.ink,
          whiteSpace: "nowrap",
        })}
      >
        {figure}
      </div>
      <div
        style={scaled({
          display: "flex",
          width: Math.max(SHORTEST_BAR, barShare * PANE_WIDTH),
          height: 20,
          marginTop: 16,
          borderRadius: "0 5px 5px 0",
          background: ahead ? theme.accent : theme.bar,
        })}
      />
      <div style={scaled({ display: "flex", marginTop: 18, fontSize: 22, color: theme.mute })}>
        {contextLine([tail && `${tail.label} ${tail.value(row)}`, samples])}
      </div>
    </div>
  );
}

export function compareCard(
  input: CardInput,
  picked: { a?: ProviderResult; b?: ProviderResult },
) {
  const { benchmark, look, scope } = input;
  const { scaled } = look;
  const board = readBoard(benchmark);
  const a = picked.a ?? board.rows[0];
  const b =
    picked.b && picked.b.slug !== a?.slug
      ? picked.b
      : board.rows.find((r) => r.slug !== a?.slug);
  if (!a || !b) return headlineCard(input, a);
  const heading = {
    ...duelTitle(benchmark, board, a, b),
    subtitle: benchmark.title,
    context: contextLine([scope, benchmark.metric, figureKind(benchmark)]),
  };
  const longest = Math.max(Math.abs(a.ms.p50), Math.abs(b.ms.p50)) || 1;
  const bothRanked = [a, b].every((r) => board.rankOf(r.slug) !== null);
  const isAhead = (row: ProviderResult, other: ProviderResult) =>
    bothRanked &&
    (benchmark.higherIsBetter ? row.ms.p50 > other.ms.p50 : row.ms.p50 < other.ms.p50);
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", gap: PANE_GAP })}>
        {[
          { row: a, other: b },
          { row: b, other: a },
        ].map(({ row, other }) => (
          <Pane
            key={row.slug}
            row={row}
            barShare={Math.abs(row.ms.p50) / longest}
            ahead={isAhead(row, other)}
            board={board}
            input={input}
          />
        ))}
      </div>
    </CardFrame>
  );
}

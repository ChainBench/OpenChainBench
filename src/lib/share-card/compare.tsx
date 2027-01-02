import { fmtUnit } from "@/lib/format";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import {
  SHORTEST_BAR,
  betterOf,
  rankText,
  readBoard,
  samplesText,
  tailColumn,
  type Board,
} from "./board";
import { DISPLAY } from "./fonts";
import {
  CardFrame,
  contextLine,
  type CardHeading,
  type CardInput,
} from "./frame";
import { headlineCard } from "./headline";
import { ProviderName } from "./provider-name";
import { fittedFontSize } from "./text";
import { CONTENT_WIDTH } from "./theme";

const PANE_GAP = 80;
const PANE_WIDTH = (CONTENT_WIDTH - PANE_GAP) / 2;
const RANK_WIDTH = 190;
const LARGEST_FIGURE = 170;

function ratioText(first: number, second: number): string | null {
  if (first <= 0 || second <= 0) return null;
  const ratio = Math.max(first, second) / Math.min(first, second);
  const digits = ratio < 2 ? 2 : ratio < 10 ? 1 : 0;
  const text = Number(ratio.toFixed(digits)).toLocaleString("en-US");
  return text === "1" ? null : `${text}×`;
}

type Duel = {
  one: ProviderResult;
  two: ProviderResult;
  ranked: boolean;
  ahead: ProviderResult | null;
};

function readDuel(
  b: Benchmark,
  board: Board,
  one: ProviderResult,
  two: ProviderResult,
): Duel {
  const ranked = [one, two].every((r) => board.rankOf(r.slug) !== null);
  return { one, two, ranked, ahead: ranked ? betterOf(b, one, two) : null };
}

function duelTitle(
  { unit }: Benchmark,
  { one, two, ranked, ahead }: Duel,
): Pick<CardHeading, "title" | "figure"> {
  if (!ranked) return { title: `${one.name} vs ${two.name}`, figure: null };
  if (!ahead) {
    const figure = fmtUnit(one.ms.p50, unit);
    return {
      title: `${one.name} and ${two.name} are tied at ${figure}`,
      figure,
    };
  }
  const behind = ahead === one ? two : one;
  const gap =
    ratioText(one.ms.p50, two.ms.p50) ??
    fmtUnit(Math.abs(one.ms.p50 - two.ms.p50), unit);
  return { title: `${ahead.name} leads ${behind.name} by ${gap}`, figure: gap };
}

function Pane({
  row,
  figureSize,
  barShare,
  ahead,
  board,
  input,
}: {
  row: ProviderResult;
  figureSize: number;
  barShare: number;
  ahead: boolean;
  board: Board;
  input: CardInput;
}) {
  const { benchmark, look } = input;
  const { theme, scaled } = look;
  const tail = tailColumn(benchmark);
  const samples = row.sampleSize ? samplesText(row.sampleSize) : null;
  return (
    <div
      style={scaled({
        display: "flex",
        flexDirection: "column",
        width: PANE_WIDTH,
      })}
    >
      <div
        style={scaled({
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        })}
      >
        <ProviderName
          slug={row.slug}
          name={row.name}
          fontSize={38}
          width={PANE_WIDTH - RANK_WIDTH}
          look={look}
        />
        <div
          style={scaled({
            display: "flex",
            fontSize: 26,
            color: theme.mute,
            whiteSpace: "nowrap",
          })}
        >
          {rankText(board, row)}
        </div>
      </div>
      <div
        style={scaled({
          display: "flex",
          marginTop: 12,
          fontFamily: DISPLAY,
          fontWeight: 700,
          fontSize: figureSize,
          lineHeight: 1.15,
          letterSpacing: "-0.04em",
          color: ahead ? theme.accent : theme.ink,
          whiteSpace: "nowrap",
        })}
      >
        {fmtUnit(row.ms.p50, benchmark.unit)}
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
      <div
        style={scaled({
          display: "flex",
          marginTop: 18,
          fontSize: 22,
          color: theme.mute,
        })}
      >
        {contextLine([tail && `${tail.label} ${tail.value(row)}`, samples])}
      </div>
    </div>
  );
}

export function compareCard(
  input: CardInput,
  picked: { a?: ProviderResult; b?: ProviderResult },
) {
  const { benchmark, look, scope, figureKind } = input;
  const { scaled } = look;
  const board = readBoard(benchmark);
  const a = picked.a ?? board.rows[0];
  const b =
    picked.b && picked.b.slug !== a?.slug
      ? picked.b
      : board.rows.find((r) => r.slug !== a?.slug);
  if (!a || !b) return headlineCard(input, a);
  const duel = readDuel(benchmark, board, a, b);
  const heading = {
    ...duelTitle(benchmark, duel),
    subtitle: benchmark.title,
    context: contextLine([scope, benchmark.metric, figureKind]),
  };
  const figureSize = Math.min(
    ...[a, b].map((row) =>
      fittedFontSize(
        fmtUnit(row.ms.p50, benchmark.unit),
        LARGEST_FIGURE,
        PANE_WIDTH,
      ),
    ),
  );
  const longest = Math.max(Math.abs(a.ms.p50), Math.abs(b.ms.p50)) || 1;
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", gap: PANE_GAP })}>
        {[a, b].map((row) => (
          <Pane
            key={row.slug}
            row={row}
            figureSize={figureSize}
            barShare={Math.abs(row.ms.p50) / longest}
            ahead={row === duel.ahead}
            board={board}
            input={input}
          />
        ))}
      </div>
    </CardFrame>
  );
}

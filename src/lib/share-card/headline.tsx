import { fmtUnit } from "@/lib/format";
import { nounFor } from "@/lib/row-noun";
import type { Benchmark, ProviderResult } from "@/types/benchmark";
import { leaders } from "@/lib/citation";
import { rankText, readBoard, tailColumn, type Board } from "./board";
import { DISPLAY } from "./fonts";
import { CardFrame, EmptyCard, contextLine, type CardInput } from "./frame";
import { CardLogo } from "./logo";
import { fittedFontSize } from "./text";
import { CONTENT_WIDTH } from "./theme";

const LARGEST_FIGURE = 260;
const LARGEST_NAME = 52;
const LOGO = 76;
const FIGURE_LINE_HEIGHT = 1.1;
const STANDING_HEIGHT = 38;

function standing(b: Benchmark, board: Board, row: ProviderResult): string {
  const field = `${board.rankedCount} ranked ${nounFor(b, board.rankedCount)}`;
  const best = b.higherIsBetter ? "highest" : "lowest";
  if (board.leads(row.slug)) {
    const tied = leaders(b).length - 1;
    return tied > 0
      ? `Tied with ${tied} ${tied === 1 ? "other" : "others"} for the ${best} of ${field}`
      : `The ${best} of ${field}`;
  }
  const top = board.rows.find((r) => board.rankOf(r.slug) !== null);
  const rank = board.rankOf(row.slug);
  const place = rank ? `#${rank} of ${field}` : rankText(board, row);
  return top
    ? `${place} · ${best}: ${fmtUnit(top.ms.p50, b.unit)}, ${top.name}`
    : place;
}

export function headlineCard(
  input: CardInput,
  featured: ProviderResult | undefined,
) {
  const { benchmark, look, scope, figureKind } = input;
  const { theme, scaled } = look;
  const board = readBoard(benchmark);
  const row = featured ?? board.rows[0];
  const heading = {
    title: benchmark.title,
    figure: null,
    largestTitle: 44,
    subtitle: benchmark.metric,
    context: contextLine([scope, figureKind]),
  };
  if (!row) return <EmptyCard input={input} heading={heading} />;
  const figure = fmtUnit(row.ms.p50, benchmark.unit);
  const tail = tailColumn(benchmark);
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", alignItems: "center", gap: 22 })}>
        <CardLogo slug={row.slug} name={row.name} size={LOGO} look={look} />
        <div
          style={scaled({
            display: "flex",
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize: fittedFontSize(
              row.name,
              LARGEST_NAME,
              CONTENT_WIDTH - LOGO - 22,
            ),
            letterSpacing: "-0.02em",
            whiteSpace: "nowrap",
          })}
        >
          {row.name}
        </div>
      </div>
      <div
        style={scaled({
          display: "flex",
          fontFamily: DISPLAY,
          fontWeight: 700,
          fontSize: fittedFontSize(figure, LARGEST_FIGURE, CONTENT_WIDTH),
          lineHeight: FIGURE_LINE_HEIGHT,
          letterSpacing: "-0.04em",
          color: board.leads(row.slug) ? theme.accent : theme.ink,
          whiteSpace: "nowrap",
        })}
      >
        {figure}
      </div>
      <div
        style={scaled({
          display: "flex",
          height: STANDING_HEIGHT,
          fontSize: 27,
          color: theme.soft,
        })}
      >
        {contextLine([
          tail && `${tail.label} ${tail.value(row)}`,
          standing(benchmark, board, row),
        ])}
      </div>
    </CardFrame>
  );
}

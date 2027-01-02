import type { ReactNode } from "react";
import { capitalized } from "@/lib/capitalized";
import { headlineParts, leaders, measuredRows } from "@/lib/citation";
import { fmtUnit } from "@/lib/format";
import { nounFor } from "@/lib/row-noun";
import type { Benchmark } from "@/types/benchmark";
import { samplesText } from "./board";
import { DISPLAY, TEXT } from "./fonts";
import { siteMark } from "./logo";
import { layoutTitle, type TitleLayout, type TitleText } from "./text";
import {
  CONTENT_WIDTH,
  LAYOUT_WIDTH,
  PADDING,
  layoutHeight,
  type CardLook,
  type CardSize,
} from "./theme";

export type CardInput = {
  benchmark: Benchmark;
  look: CardLook;
  scope: string;
  metric: string | null;
  figureKind: string | null;
  namesLeader: boolean;
};

export type CardHeading = TitleText & {
  subtitle: string | null;
  context: string;
};

export function contextLine(parts: (string | null)[]): string {
  return parts.filter(Boolean).join(" · ");
}

export function boardHeading(
  { benchmark, scope, metric, figureKind, namesLeader }: CardInput,
  visible: string[],
  notes: (string | null)[],
): CardHeading {
  const context = contextLine([scope, figureKind, ...notes]);
  const [top] = leaders(benchmark);
  const { claim } = headlineParts(benchmark);
  if (!namesLeader || !top || !claim || !visible.includes(top.slug)) {
    return {
      title: benchmark.title,
      figure: null,
      subtitle: metric && capitalized(metric),
      context,
    };
  }
  return {
    title: claim,
    figure: fmtUnit(top.value, benchmark.unit),
    subtitle: benchmark.title,
    context,
  };
}

const HEADER_HEIGHT = 36;
const TITLE_GAP = 40;
const TITLE_LINE_HEIGHT = 1.08;
const SUBTITLE = { gap: 14, fontSize: 25, height: 36 };
const CONTEXT = { gap: 2, fontSize: 20, height: 30 };
const BODY_GAP = 26;
const FOOTER = { padding: 20, height: 28 };

const titleHeight = (title: TitleLayout) =>
  Math.ceil(title.fontSize * TITLE_LINE_HEIGHT) * title.lines.length;

export function bodyHeight(size: CardSize, heading: CardHeading): number {
  const title = layoutTitle(heading, CONTENT_WIDTH);
  const head =
    HEADER_HEIGHT +
    TITLE_GAP +
    titleHeight(title) +
    (heading.subtitle ? SUBTITLE.gap + SUBTITLE.height : 0) +
    CONTEXT.gap +
    CONTEXT.height;
  const foot = 1 + FOOTER.padding + FOOTER.height;
  return (
    layoutHeight(size) -
    PADDING.top -
    PADDING.bottom -
    head -
    foot -
    2 * BODY_GAP
  );
}

function formatTimestamp(iso: string): string {
  const at = new Date(iso);
  const date = at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const time = at.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return `${date} · ${time} UTC`;
}

function Header({ benchmark, look: { theme, scaled } }: CardInput) {
  return (
    <div
      style={scaled({
        display: "flex",
        height: HEADER_HEIGHT,
        alignItems: "center",
        justifyContent: "space-between",
      })}
    >
      <div style={scaled({ display: "flex", alignItems: "center", gap: 14 })}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={siteMark(theme.ink)}
          alt=""
          style={scaled({ width: HEADER_HEIGHT, height: HEADER_HEIGHT })}
        />
        <div
          style={scaled({
            display: "flex",
            fontSize: 26,
            fontWeight: 600,
            letterSpacing: "-0.015em",
          })}
        >
          OpenChainBench
        </div>
      </div>
      <div style={scaled({ display: "flex", fontSize: 20, color: theme.mute })}>
        {formatTimestamp(benchmark.lastRunAt)}
      </div>
    </div>
  );
}

function Title({ heading, look }: { heading: CardHeading; look: CardLook }) {
  const { theme, scaled } = look;
  const { fontSize, lines } = layoutTitle(heading, CONTENT_WIDTH);
  return (
    <div
      style={scaled({
        display: "flex",
        flexDirection: "column",
        marginTop: TITLE_GAP,
      })}
    >
      {lines.map((words, at) => (
        <div
          key={at}
          style={scaled({
            display: "flex",
            height: Math.ceil(fontSize * TITLE_LINE_HEIGHT),
            gap: fontSize * 0.23,
            fontFamily: DISPLAY,
            fontWeight: 700,
            fontSize,
            lineHeight: TITLE_LINE_HEIGHT,
            letterSpacing: "-0.025em",
            whiteSpace: "nowrap",
          })}
        >
          {words.map((word, i) => (
            <span
              key={i}
              style={scaled({ color: word.accent ? theme.accent : theme.ink })}
            >
              {word.text}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function TextLine({
  text,
  color,
  style,
  scaled,
}: {
  text: string;
  color: string;
  style: { gap: number; fontSize: number; height: number };
  scaled: CardLook["scaled"];
}) {
  return (
    <div
      style={scaled({
        display: "block",
        width: CONTENT_WIDTH,
        height: style.height,
        marginTop: style.gap,
        fontSize: style.fontSize,
        lineHeight: style.height / style.fontSize,
        color,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      })}
    >
      {text}
    </div>
  );
}

function Footer({ benchmark, look: { theme, scaled } }: CardInput) {
  const count = measuredRows(benchmark).length;
  const noun = nounFor(benchmark, count);
  return (
    <div
      style={scaled({
        display: "flex",
        justifyContent: "space-between",
        borderTop: `1px solid ${theme.rule}`,
        paddingTop: FOOTER.padding,
        height: 1 + FOOTER.padding + FOOTER.height,
        fontSize: 20,
        color: theme.mute,
      })}
    >
      <div style={scaled({ display: "flex" })}>
        <span style={scaled({ color: theme.ink, fontWeight: 600 })}>
          openchainbench.com
        </span>
        <span>/benchmarks/{benchmark.slug}</span>
      </div>
      <div style={scaled({ display: "flex" })}>
        {`${count} ${noun} measured · ${samplesText(benchmark.sampleSize)}`}
      </div>
    </div>
  );
}

export function CardFrame({
  input,
  heading,
  children,
}: {
  input: CardInput;
  heading: CardHeading;
  children: ReactNode;
}) {
  const { theme, size, scaled } = input.look;
  return (
    <div
      style={scaled({
        display: "flex",
        flexDirection: "column",
        width: LAYOUT_WIDTH,
        height: layoutHeight(size),
        padding: `${PADDING.top}px ${PADDING.x}px ${PADDING.bottom}px`,
        background: theme.paper,
        color: theme.ink,
        fontFamily: TEXT,
        fontWeight: 500,
      })}
    >
      <Header {...input} />
      <Title heading={heading} look={input.look} />
      {heading.subtitle && (
        <TextLine
          text={heading.subtitle}
          color={theme.soft}
          style={SUBTITLE}
          scaled={scaled}
        />
      )}
      <TextLine
        text={heading.context}
        color={theme.mute}
        style={CONTEXT}
        scaled={scaled}
      />
      <div
        style={scaled({
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          height: bodyHeight(size, heading),
          margin: `${BODY_GAP}px 0`,
        })}
      >
        {children}
      </div>
      <Footer {...input} />
    </div>
  );
}

export function EmptyCard({
  input,
  heading,
}: {
  input: CardInput;
  heading: CardHeading;
}) {
  const { theme, scaled } = input.look;
  return (
    <CardFrame input={input} heading={heading}>
      <div style={scaled({ display: "flex", fontSize: 52, color: theme.mute })}>
        No measured value yet
      </div>
    </CardFrame>
  );
}

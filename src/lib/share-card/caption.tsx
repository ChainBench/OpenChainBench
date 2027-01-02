import type { ProviderResult } from "@/types/benchmark";
import { unrankedCaption } from "./board";
import { CONTENT_WIDTH, type CardLook } from "./theme";

export const CAPTION = { height: 30, fontSize: 18 } as const;

export function Caption({
  text,
  side,
  look: { theme, scaled },
}: {
  text: string;
  side: "left" | "right";
  look: CardLook;
}) {
  return (
    <div
      style={scaled({
        display: "flex",
        flexShrink: 0,
        justifyContent: side === "right" ? "flex-end" : "flex-start",
        width: CONTENT_WIDTH,
        height: CAPTION.height,
      })}
    >
      <div
        style={scaled({
          display: "block",
          maxWidth: CONTENT_WIDTH,
          fontSize: CAPTION.fontSize,
          lineHeight: CAPTION.height / CAPTION.fontSize,
          color: theme.mute,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        })}
      >
        {text}
      </div>
    </div>
  );
}

export function UnrankedCaption({
  rows,
  mark,
  look,
}: {
  rows: ProviderResult[];
  mark?: string;
  look: CardLook;
}) {
  const caption = unrankedCaption(rows);
  const text = mark ? `${mark} ${caption}` : caption;
  return <Caption text={text} side="left" look={look} />;
}

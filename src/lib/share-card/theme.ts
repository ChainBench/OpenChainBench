import type { CSSProperties } from "react";

export const THEMES = {
  light: {
    paper: "#fbfaf7",
    ink: "#14130f",
    soft: "#55524a",
    mute: "#77736a",
    rule: "#e4e0d6",
    bar: "#d3cec2",
    line: "#9c978b",
    accent: "#ea580c",
  },
  dark: {
    paper: "#0d0e11",
    ink: "#f6f4ef",
    soft: "#c2beb4",
    mute: "#98948a",
    rule: "#2a2c31",
    bar: "#43454c",
    line: "#77746c",
    accent: "#fb923c",
  },
} as const;

type CardTheme = (typeof THEMES)[keyof typeof THEMES];

export const LOGO_CHIP = "#ffffff";

export const CARD_SIZES = {
  "1200x630": { width: 1200, height: 630 },
  "1600x900": { width: 1600, height: 900 },
} as const;

export type CardSizeId = keyof typeof CARD_SIZES;
export type CardSize = (typeof CARD_SIZES)[CardSizeId];

const isCardSizeId = (id: string): id is CardSizeId =>
  Object.hasOwn(CARD_SIZES, id);

export function cardSize(param: string | null): CardSize {
  return CARD_SIZES[param && isCardSizeId(param) ? param : "1200x630"];
}

export const LAYOUT_WIDTH = 1600;
export const PADDING = { top: 60, x: 88, bottom: 52 } as const;
export const CONTENT_WIDTH = LAYOUT_WIDTH - 2 * PADDING.x;

export function layoutHeight(size: CardSize): number {
  return Math.round((size.height * LAYOUT_WIDTH) / size.width);
}

const UNITLESS = new Set([
  "flexGrow",
  "flexShrink",
  "fontWeight",
  "lineHeight",
]);

type StyleScale = (style: CSSProperties) => CSSProperties;

function styleScale(size: CardSize): StyleScale {
  const factor = size.width / LAYOUT_WIDTH;
  const scaled = (key: string, value: unknown) => {
    if (typeof value === "number")
      return UNITLESS.has(key) ? value : value * factor;
    if (typeof value !== "string") return value;
    return value.replace(
      /([\d.]+)px/g,
      (_, length) => `${Number(length) * factor}px`,
    );
  };
  return (style) =>
    Object.fromEntries(
      Object.entries(style).map(([key, value]) => [key, scaled(key, value)]),
    );
}

export type CardLook = { theme: CardTheme; size: CardSize; scaled: StyleScale };

export function cardLook(theme: CardTheme, size: CardSize): CardLook {
  return { theme, size, scaled: styleScale(size) };
}

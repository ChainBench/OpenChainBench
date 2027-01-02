const GLYPH_WIDTHS: [RegExp, number][] = [
  [/[il.,:;'|!’·]/, 0.3],
  [/[fjrtI()/ -]/, 0.4],
  [/[mwMW@%…]/, 0.95],
  [/[A-Z&]/, 0.72],
  [/[$×+−0-9]/, 0.65],
];
const COMMON_GLYPH_WIDTH = 0.59;
const MONO_GLYPH_WIDTH = 0.6;
const DISPLAY_TO_TEXT_WIDTH = 0.9;

export function textWidth(text: string, fontSize: number): number {
  const ems = [...text].reduce(
    (sum, glyph) =>
      sum +
      (GLYPH_WIDTHS.find(([pattern]) => pattern.test(glyph))?.[1] ??
        COMMON_GLYPH_WIDTH),
    0,
  );
  return ems * fontSize;
}

function displayWidth(text: string, fontSize: number): number {
  return textWidth(text, fontSize) * DISPLAY_TO_TEXT_WIDTH;
}

export function monoWidth(text: string, fontSize: number): number {
  return text.length * MONO_GLYPH_WIDTH * fontSize;
}

export function widest(widths: number[]): number {
  return Math.ceil(Math.max(0, ...widths));
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

type TitleWord = { text: string; accent: boolean };

function titleWords(title: string, figure: string | null): TitleWord[] {
  const at = figure ? title.lastIndexOf(` ${figure}`) + 1 : 0;
  const plain = (text: string) =>
    text
      .split(" ")
      .filter(Boolean)
      .map((word) => ({ text: word, accent: false }));
  if (!figure || at === 0) return plain(title);
  return [
    ...plain(title.slice(0, at)),
    { text: figure, accent: true },
    ...plain(title.slice(at + figure.length)),
  ];
}

const sentence = (words: TitleWord[]) => words.map((w) => w.text).join(" ");

function greedyLines(
  words: TitleWord[],
  fits: (line: TitleWord[]) => boolean,
): TitleWord[][] {
  return words.reduce<TitleWord[][]>((lines, word) => {
    const last = lines[lines.length - 1];
    return last && fits([...last, word])
      ? [...lines.slice(0, -1), [...last, word]]
      : [...lines, [word]];
  }, []);
}

function balancedPair(words: TitleWord[]): TitleWord[][] {
  const longer = (at: number) =>
    Math.max(
      displayWidth(sentence(words.slice(0, at)), 1),
      displayWidth(sentence(words.slice(at)), 1),
    );
  const breaks = words.slice(1).map((_, i) => i + 1);
  const best = breaks.reduce((a, b) => (longer(b) < longer(a) ? b : a));
  return [words.slice(0, best), words.slice(best)];
}

const TITLE_SIZES = [62, 56, 50, 44, 38, 34];
const TITLE_LINES = 2;

export type TitleText = {
  title: string;
  figure: string | null;
  largestTitle?: number;
};

export type TitleLayout = { fontSize: number; lines: TitleWord[][] };

export function layoutTitle(
  { title, figure, largestTitle = TITLE_SIZES[0] }: TitleText,
  width: number,
): TitleLayout {
  const words = titleWords(title, figure);
  const sizes = TITLE_SIZES.filter((fontSize) => fontSize <= largestTitle);
  const wrapped = sizes.map((fontSize) => ({
    fontSize,
    lines: greedyLines(
      words,
      (line) => displayWidth(sentence(line), fontSize) <= width,
    ),
  }));
  const layout =
    wrapped.find(({ lines }) => lines.length <= TITLE_LINES) ??
    wrapped[wrapped.length - 1];
  return layout.lines.length === 2
    ? { ...layout, lines: balancedPair(words) }
    : layout;
}

const WIDEST_DIGITS = 1.09;

export function fittedFontSize(
  text: string,
  largest: number,
  width: number,
): number {
  const needed = displayWidth(text, largest) * WIDEST_DIGITS;
  return Math.min(largest, Math.floor((largest * width) / needed));
}

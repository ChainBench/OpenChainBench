import { readFileSync } from "node:fs";
import { join } from "node:path";

export const TEXT = "Inter";
export const DISPLAY = "Inter Tight";
const MONO = "JetBrains Mono";

export const MONO_TEXT = { fontFamily: MONO, fontWeight: 600 } as const;

const FILES = [
  { name: TEXT, weight: 500, file: "Inter-Medium.ttf" },
  { name: TEXT, weight: 600, file: "Inter-SemiBold.ttf" },
  { name: DISPLAY, weight: 700, file: "InterTight-Bold.ttf" },
  { name: MONO, weight: 600, file: "JetBrainsMono-SemiBold.ttf" },
] as const;

function loadFonts() {
  return FILES.map(({ name, weight, file }) => ({
    name,
    weight,
    style: "normal" as const,
    data: readFileSync(join(process.cwd(), "src/app/fonts/cards", file)),
  }));
}

let loaded: ReturnType<typeof loadFonts> | null = null;

export function cardFonts() {
  loaded ??= loadFonts();
  return loaded;
}

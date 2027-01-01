/**
 * Shared rule for the year-label tests: a year typed as the freshness tag
 * of a title, question or description goes stale on 1 January; the render
 * clock ({{year}}, getUTCFullYear in generateMetadata) does not.
 *
 * A dated fact keeps its year and is allowed: "in October 2025", "since
 * 2026", "Q3 2026", "a 2022 settlement", "2026-12-24". Anything else that carries a four-digit
 * year in a label field is reported.
 */
const MONTH =
  "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
const DATED = new RegExp(
  `(?:${MONTH}\\.?\\s+(?:\\d{1,2},?\\s+)?20\\d\\d|\\b(?:since|until|through|before|after|from)\\s+20\\d\\d|\\bQ[1-4]\\s+20\\d\\d|\\bH[12]\\s+20\\d\\d|\\b(?:a|an|the)\\s+20\\d\\d\\b)`,
  "gi",
);
const BARE_YEAR = /(?<![\d\-/.])20\d\d(?![\-\d/])/;

export function typedYearLabel(text: string): boolean {
  return BARE_YEAR.test(text.replace(DATED, ""));
}

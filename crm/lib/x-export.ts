const COLUMNS = {
  impressions: "Impressions",
  likes: "Likes",
  engagements: "Engagements",
  bookmarks: "Bookmarks",
  shares: "Shares",
  newFollows: "New follows",
  unfollows: "Unfollows",
  replies: "Replies",
  reposts: "Reposts",
  profileVisits: "Profile visits",
  postsCreated: "Create Post",
  videoViews: "Video views",
  mediaViews: "Media views",
} as const;
const DATE_COLUMN = "Date";

export type XCount = keyof typeof COLUMNS;
export type XCounts = Record<XCount, number>;
export type XDay = { day: string; counts: XCounts };
export type XRefusal = { ok: false; problem: string; advice: string };
export type XExport =
  | { ok: true; days: XDay[]; ignored: string[] }
  | XRefusal;

export const X_COUNTS = Object.keys(COLUMNS) as XCount[];
export const MAX_FILE_BYTES = 256 * 1024;
const MAX_DAYS = 400;
const MAX_QUOTED_CHARS = 40;

const DOWNLOAD_AGAIN =
  "Nothing was imported. Download the file from X again and import it " +
  "without editing it.";
const SET_ENGLISH =
  "Nothing was imported. Set X to English, download the file from the " +
  "Overview tab of X Analytics again, then import it here.";
const CHOOSE_OVERVIEW =
  "Nothing was imported. Choose the file from the Overview tab of X " +
  "Analytics.";

const refuse = (problem: string, advice = DOWNLOAD_AGAIN): XRefusal =>
  ({ ok: false, problem, advice });

const shorten = (text: string) =>
  text.length > MAX_QUOTED_CHARS
    ? `${text.slice(0, MAX_QUOTED_CHARS)}…`
    : text;

export function sizeRefusal(bytes: number): XRefusal | null {
  if (bytes <= MAX_FILE_BYTES) return null;
  const size = bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return refuse(
    `This file is ${size}. The limit is ${MAX_FILE_BYTES / 1024} KB, and a ` +
      "year of figures is about 25 KB.",
    CHOOSE_OVERVIEW,
  );
}

function cellsOf(line: string): string[] | null {
  const cells = `,${line}`.match(/,(?:"[^"]*"|[^,"]*)/g) ?? [];
  if (cells.join("").length !== line.length + 1) return null;
  return cells.map((cell) => cell.slice(1).replace(/^"(.*)"$/, "$1").trim());
}

function isoDayOf(date: string): string | null {
  const parts = /^(\w{3}), (\w{3}) (\d{1,2}), (\d{4})$/.exec(date);
  if (!parts) return null;
  const [, weekday, month, dayOfMonth, year] = parts;
  const http =
    `${weekday}, ${dayOfMonth.padStart(2, "0")} ${month} ${year} 00:00:00 GMT`;
  const at = new Date(http);
  return at.toUTCString() === http ? at.toISOString().slice(0, 10) : null;
}

function headerRefusal(header: string[]): XRefusal | null {
  const expected = [DATE_COLUMN, ...Object.values(COLUMNS)];
  const missing = expected.filter((name) => !header.includes(name));
  if (missing.length > 0) {
    return refuse(
      "This is not an account overview file from X in English. Columns " +
        `missing: ${missing.join(", ")}.`,
      SET_ENGLISH,
    );
  }
  const twice = expected.find(
    (name) => header.indexOf(name) !== header.lastIndexOf(name),
  );
  return twice ? refuse(`The column ${twice} appears twice.`) : null;
}

function readDay(
  cells: string[],
  header: string[],
  now: number,
): XDay | string {
  const date = cells[header.indexOf(DATE_COLUMN)];
  const day = isoDayOf(date);
  if (!day) {
    return `"${shorten(date)}" is not a date like "Mon, Mar 9, 2026".`;
  }
  if (Date.parse(day) > now) return `${date} is in the future.`;
  const counts: Partial<XCounts> = {};
  for (const key of X_COUNTS) {
    const cell = cells[header.indexOf(COLUMNS[key])];
    const value = /^\d+$/.test(cell) ? Number(cell) : NaN;
    if (!Number.isSafeInteger(value)) {
      return `${COLUMNS[key]} is "${shorten(cell)}", not a whole number.`;
    }
    counts[key] = value;
  }
  return { day, counts: counts as XCounts };
}

export function readXExport(text: string, now: number): XExport {
  const [first, ...lines] =
    text.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  const header = cellsOf(first) ?? [];
  const badHeader = headerRefusal(header);
  if (badHeader) return badHeader;
  if (lines.length === 0) return refuse("This file has no day in it.");
  if (lines.length > MAX_DAYS) {
    return refuse(
      `This file has ${lines.length} days. The limit is ${MAX_DAYS}.`,
      "Nothing was imported. Choose a period of one year or less on X, then " +
        "download the file again.",
    );
  }
  const lineOfDay = new Map<string, number>();
  const days: XDay[] = [];
  for (const [i, line] of lines.entries()) {
    const at = i + 2;
    const cells = cellsOf(line);
    if (!cells) return refuse(`Line ${at}: the quotes are not closed right.`);
    if (cells.length !== header.length) {
      return refuse(
        `Line ${at}: expected ${header.length} values, found ${cells.length}.`,
      );
    }
    const read = readDay(cells, header, now);
    if (typeof read === "string") return refuse(`Line ${at}: ${read}`);
    const seen = lineOfDay.get(read.day);
    if (seen) return refuse(`Line ${at}: this day is already on line ${seen}.`);
    lineOfDay.set(read.day, at);
    days.push(read);
  }
  const known: string[] = [DATE_COLUMN, ...Object.values(COLUMNS)];
  const ignored = header
    .filter((name) => name !== "" && !known.includes(name))
    .map(shorten);
  return { ok: true, days, ignored };
}

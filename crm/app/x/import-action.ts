import { z } from "zod";
import { fmtDay, fmtDays, plural } from "@/components/ui";
import type { SaveResult, XDaysStore } from "@/lib/x-days";
import { readXExport, sizeRefusal, type XDay } from "@/lib/x-export";
import { isOver } from "@/lib/x-figures";

export type ImportOutcome = {
  kind: "done" | "unchanged" | "failed";
  message: string;
  advice: string | null;
};
type Accepted = Extract<SaveResult, { kind: "saved" | "unchanged" }>;

export type ImportSetup = {
  signedIn: () => Promise<boolean>;
  days: XDaysStore;
  refresh: () => void;
  now: () => number;
};

const downloadTime = z.coerce.number().int().positive();

const failed = (message: string, advice: string): ImportOutcome =>
  ({ kind: "failed", message, advice });

const SESSION_ENDED = failed("Your session ended.",
  "Nothing was changed. Log in again.");
const FAILURES = {
  unreadable: failed("The stored X figures cannot be read.",
    "Nothing was changed. Reload this page to see how to repair them."),
  not_written: failed("The figures could not be saved.",
    "The previous figures are unchanged. Try again; if it fails again, " +
      "check the volume of the CRM on Railway."),
  nothing_to_undo: failed("There is no import to undo.",
    "Nothing was changed. Only the last import can be undone."),
} as const;

function importAdvice(
  days: XDay[],
  saved: Accepted,
  ignored: string[],
): string | null {
  const { kept } = saved;
  const open = days
    .filter(({ day }) => !isOver(day, saved.days[day].downloadedAt))
    .map(({ day }) => fmtDay(day));
  const notes = [
    saved.kind === "unchanged" && saved.canUndo &&
      '"Undo last import" still applies to the import before this file.',
    kept.length > 0 &&
      `${plural(kept.length, "day")} kept as already imported: those ` +
        "figures come from a file downloaded later than this one.",
    open.length > 0 &&
      `${open.length === 1 ? `${open[0]} was` : `${open.length} days were`} ` +
        "not over when the file was downloaded. Download and import again " +
        "later to complete the figures.",
    ignored.length > 0 && `Ignored, not in the CRM: ${ignored.join(", ")}.`,
  ].filter((note) => note !== false);
  return notes.length > 0 ? notes.join(" ") : null;
}

export async function importXFile(
  form: FormData,
  { signedIn, days, refresh, now }: ImportSetup,
): Promise<ImportOutcome> {
  if (!(await signedIn())) return SESSION_ENDED;
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return failed("No file was chosen, or it is empty.",
      "Nothing was imported. Choose the .csv file downloaded from X.");
  }
  const importedAt = now();
  const read = sizeRefusal(file.size) ??
    readXExport(await file.text(), importedAt);
  if (!read.ok) return failed(read.problem, read.advice);
  const claimed = downloadTime.safeParse(form.get("downloadedAt"));
  const downloadedAt = claimed.success
    ? Math.min(claimed.data, importedAt)
    : importedAt;
  const saved = await days.add({ days: read.days, downloadedAt, importedAt });
  refresh();
  if (saved.kind !== "saved" && saved.kind !== "unchanged") {
    return FAILURES[saved.kind];
  }
  const known = read.days.map(({ day }) => day).sort();
  const covered = `${plural(known.length, "day")}, ` +
    fmtDays(known[0], known[known.length - 1]);
  const tally = `${saved.added} new, ${saved.updated} updated.`;
  const advice = importAdvice(read.days, saved, read.ignored);
  if (saved.kind === "unchanged") {
    const message = `This file changed nothing: ${covered}, ${tally}`;
    return { kind: "unchanged", message, advice };
  }
  return { kind: "done", message: `Imported ${covered}: ${tally}`, advice };
}

export async function undoXImport(
  { signedIn, days, refresh }: Omit<ImportSetup, "now">,
): Promise<ImportOutcome> {
  if (!(await signedIn())) return SESSION_ENDED;
  const undone = await days.undo();
  refresh();
  if (undone.kind !== "undone") return FAILURES[undone.kind];
  return {
    kind: "done",
    message: "Last import undone. The figures are as they were before it.",
    advice: null,
  };
}

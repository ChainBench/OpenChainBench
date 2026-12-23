import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { X_COUNTS, type XDay } from "@/lib/x-export";

const storedDay = z.strictObject({
  counts: z.record(z.enum(X_COUNTS), z.int().nonnegative()),
  downloadedAt: z.int().nonnegative(),
});
const stateSchema = z.strictObject({
  days: z.record(z.iso.date(), storedDay),
  importedAt: z.int().nullable(),
});
const fileSchema = stateSchema.extend({ previous: stateSchema.nullable() });

type State = z.infer<typeof stateSchema>;
type Stored = z.infer<typeof fileSchema>;
export type XDays = State["days"];
export type XDaysRead =
  | ({ kind: "ready"; canUndo: boolean } & State)
  | { kind: "unreadable" };
export type XImport = {
  days: XDay[];
  downloadedAt: number;
  importedAt: number;
};
type Merged = {
  days: XDays;
  added: number;
  updated: number;
  kept: string[];
};
export type SaveResult =
  | ({ kind: "saved" } & Merged)
  | ({ kind: "unchanged"; canUndo: boolean } & Merged)
  | { kind: "unreadable" }
  | { kind: "not_written" };
export type UndoResult =
  | { kind: "undone" }
  | { kind: "nothing_to_undo" }
  | { kind: "unreadable" }
  | { kind: "not_written" };

const NO_DAYS: Stored = { days: {}, importedAt: null, previous: null };

const isMissing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

function merge(stored: XDays, { days, downloadedAt }: XImport) {
  const merged: Merged = {
    days: { ...stored },
    added: 0,
    updated: 0,
    kept: [],
  };
  let changed = false;
  for (const { day, counts } of days) {
    const known = stored[day];
    const differs = known &&
      X_COUNTS.some((key) => known.counts[key] !== counts[key]);
    if (known && known.downloadedAt >= downloadedAt) {
      if (differs) merged.kept.push(day);
      continue;
    }
    if (!known) merged.added += 1;
    else if (differs) merged.updated += 1;
    merged.days[day] = { counts, downloadedAt };
    changed = true;
  }
  return { merged, changed };
}

export function createXDays(dir: string) {
  const file = path.join(dir, "x-days.json");
  let queue: Promise<unknown> = Promise.resolve();

  function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
    const run = queue.then(job);
    queue = run.catch(() => undefined);
    return run;
  }

  async function load(): Promise<Stored | null> {
    try {
      return fileSchema.parse(JSON.parse(await fs.readFile(file, "utf8")));
    } catch (error) {
      if (isMissing(error)) return NO_DAYS;
      console.error("x-days.json is unreadable", error);
      return null;
    }
  }

  async function save(next: Stored): Promise<boolean> {
    const draft = `${file}.${process.pid}.tmp`;
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(draft, JSON.stringify(next));
      await fs.rename(draft, file);
      return true;
    } catch (error) {
      console.error("x-days.json could not be written", error);
      await fs.rm(draft, { force: true }).catch(() => undefined);
      return false;
    }
  }

  return {
    async read(): Promise<XDaysRead> {
      const stored = await load();
      if (!stored) return { kind: "unreadable" };
      const { previous, ...state } = stored;
      return { kind: "ready", canUndo: previous !== null, ...state };
    },

    add: (incoming: XImport): Promise<SaveResult> =>
      oneAtATime(async () => {
        const stored = await load();
        if (!stored) return { kind: "unreadable" };
        const { days, importedAt, previous } = stored;
        const { merged, changed } = merge(days, incoming);
        const sameFigures = merged.added + merged.updated === 0;
        const next = sameFigures
          ? { ...stored, days: merged.days }
          : {
              days: merged.days,
              importedAt: incoming.importedAt,
              previous: { days, importedAt },
            };
        const written = !changed || await save(next);
        if (!written) return { kind: "not_written" };
        return sameFigures
          ? { kind: "unchanged", canUndo: previous !== null, ...merged }
          : { kind: "saved", ...merged };
      }),

    undo: (): Promise<UndoResult> =>
      oneAtATime(async () => {
        const stored = await load();
        if (!stored) return { kind: "unreadable" };
        if (!stored.previous) return { kind: "nothing_to_undo" };
        const written = await save({ ...stored.previous, previous: null });
        return { kind: written ? "undone" : "not_written" };
      }),
  };
}

export type XDaysStore = ReturnType<typeof createXDays>;

export const xDays = createXDays(
  process.env.SNAPSHOT_DIR ?? path.join(process.cwd(), ".snapshots"),
);

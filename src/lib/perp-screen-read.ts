import { z } from "zod";
import { readCohortSnapshotResult } from "@/lib/cohort-snapshot";

export const PERP_SCREEN_REVALIDATE_SEC = 300;
const SNAPSHOT_DELAYED_AFTER_MS = 10 * 60_000;

const DETAIL_MAX_CHARS = 500;

export type ScreenBlob<T> =
  | { state: "found"; screen: T }
  | { state: "missing" }
  | { state: "unreadable"; detail: string };

export type ScreenRead<T> =
  | { state: "live"; screen: T }
  | { state: "delayed"; screen: T }
  | { state: "missing" }
  | { state: "error" };

export function screenOf<T>(read: ScreenRead<T>): T | null {
  return read.state === "live" || read.state === "delayed" ? read.screen : null;
}

class ScreenUnreachableError extends Error {
  readonly code = "screen_unreachable";
}

type ScreenVenue = { asOf?: string | undefined; stale: boolean };
type TimedScreen = { snapshotAt: string; venues: readonly ScreenVenue[] };

export async function readScreenBlob<T>(
  key: string,
  schema: z.ZodType<T>,
): Promise<ScreenBlob<T>> {
  const read = await readCohortSnapshotResult<unknown>(key);
  switch (read.status) {
    case "ok": {
      const parsed = schema.safeParse(read.data);
      if (parsed.success) return { state: "found", screen: parsed.data };
      const detail = z.prettifyError(parsed.error).slice(0, DETAIL_MAX_CHARS);
      return { state: "unreadable", detail: `decode: ${detail}` };
    }
    case "missing":
    case "expired":
      return { state: "missing" };
    case "unconfigured":
      return { state: "unreadable", detail: "cohort KV is not configured" };
    case "malformed":
      return { state: "unreadable", detail: "decode: not a snapshot envelope" };
    case "unreachable":
      throw new ScreenUnreachableError(`read ${key}: ${read.detail}`);
  }
}

function olderThan(iso: string | undefined, ms: number, now: Date): boolean {
  if (!iso) return true;
  const at = Date.parse(iso);
  return !Number.isFinite(at) || now.getTime() - at > ms;
}

function atRead<T extends TimedScreen>(screen: T, now: Date): ScreenRead<T> {
  const venues = screen.venues.map((v) => ({
    ...v,
    stale: v.stale || olderThan(v.asOf, SNAPSHOT_DELAYED_AFTER_MS, now),
  }));
  const timed = { ...screen, venues };
  return olderThan(screen.snapshotAt, SNAPSHOT_DELAYED_AFTER_MS, now)
    ? { state: "delayed", screen: timed }
    : { state: "live", screen: timed };
}

export async function readScreen<T extends TimedScreen>(
  label: string,
  read: () => Promise<ScreenBlob<T>>,
  now: Date,
): Promise<ScreenRead<T>> {
  let blob: ScreenBlob<T>;
  try {
    blob = await read();
  } catch (err) {
    console.error(`[${label}] snapshot read failed`, err);
    return { state: "error" };
  }
  switch (blob.state) {
    case "found":
      return atRead(blob.screen, now);
    case "missing":
      return { state: "missing" };
    case "unreadable":
      console.error(`[${label}] snapshot unreadable: ${blob.detail}`);
      return { state: "error" };
  }
}

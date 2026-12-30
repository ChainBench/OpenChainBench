import { z } from "zod";
import {
  snapshotSchema,
  type PerpMarketsSnapshot,
} from "@/lib/perp-markets/snapshot-schema";

const DEFAULT_SNAPSHOT_URL =
  "https://kv.openchainbench.com/aggregate/perp-markets/snapshot.json";
const READ_TIMEOUT_MS = 10_000;

const configSchema = z.object({
  PERP_MARKETS_SNAPSHOT_URL: z
    .url({ protocol: /^https?$/ })
    .default(DEFAULT_SNAPSHOT_URL),
});

export type SnapshotSourceErrorCode =
  | "config"
  | "timeout"
  | "unreachable"
  | "upstream_status"
  | "decode";

export class SnapshotSourceError extends Error {
  readonly code: SnapshotSourceErrorCode;

  constructor(
    code: SnapshotSourceErrorCode,
    detail: string,
    options?: { cause?: unknown },
  ) {
    super(`perp-markets snapshot ${code}: ${detail}`, options);
    this.name = "SnapshotSourceError";
    this.code = code;
  }
}

function errorDetail(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause instanceof Error ? ` (${err.cause.message})` : "";
  return `${err.name}: ${err.message}${cause}`;
}

export function perpMarketsSnapshotUrl(
  env: Record<string, string | undefined>,
): string {
  const parsed = configSchema.safeParse({
    PERP_MARKETS_SNAPSHOT_URL:
      env.PERP_MARKETS_SNAPSHOT_URL?.trim() || undefined,
  });
  if (!parsed.success) {
    throw new SnapshotSourceError(
      "config",
      "PERP_MARKETS_SNAPSHOT_URL is not an http(s) URL",
      { cause: parsed.error },
    );
  }
  return parsed.data.PERP_MARKETS_SNAPSHOT_URL;
}

async function fetchBody(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
  } catch (err) {
    const code =
      err instanceof Error && err.name === "TimeoutError"
        ? "timeout"
        : "unreachable";
    throw new SnapshotSourceError(code, errorDetail(err), { cause: err });
  }
  if (!res.ok) {
    throw new SnapshotSourceError("upstream_status", `HTTP ${res.status}`);
  }
  try {
    return await res.json();
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    const code = timedOut ? "timeout" : "decode";
    throw new SnapshotSourceError(code, errorDetail(err), { cause: err });
  }
}

export async function readPerpMarketsSnapshot(
  url: string,
): Promise<PerpMarketsSnapshot> {
  const body = await fetchBody(url);
  const parsed = snapshotSchema.safeParse(body);
  if (!parsed.success) {
    throw new SnapshotSourceError(
      "decode",
      z.prettifyError(parsed.error).slice(0, 500),
      { cause: parsed.error },
    );
  }
  return parsed.data;
}

import { z } from "zod";

const TIMEOUT_MS = 8_000;

export const decimal = z
  .union([z.number(), z.string().trim().min(1)])
  .transform(Number)
  .pipe(z.number().finite());

export class VenueHttpError extends Error {
  readonly code = "venue_http_error";

  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`${url} answered HTTP ${status}`);
  }
}

export async function getJson<T>(
  url: string,
  schema: z.ZodType<T>,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new VenueHttpError(url, res.status);
  return schema.parse(await res.json());
}

export function postJson<T>(
  url: string,
  body: unknown,
  schema: z.ZodType<T>,
): Promise<T> {
  return getJson(url, schema, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

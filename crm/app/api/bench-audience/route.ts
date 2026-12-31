import { createHash, timingSafeEqual } from "node:crypto";
import { benchAudience } from "@/lib/bench-audience";
import { readSnapshot } from "@/lib/snapshot";

const MIN_TOKEN_LENGTH = 32;
const headers = { "Cache-Control": "private, no-store" };

const digest = (value: string) => createHash("sha256").update(value).digest();

export async function GET(request: Request) {
  const token = process.env.BENCH_AUDIENCE_TOKEN ?? "";
  if (token.length < MIN_TOKEN_LENGTH) {
    return Response.json({ error: "unconfigured" }, { status: 503, headers });
  }
  const sent = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(digest(sent), digest(`Bearer ${token}`))) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers });
  }
  return Response.json(benchAudience(await readSnapshot(), Date.now()), {
    headers,
  });
}

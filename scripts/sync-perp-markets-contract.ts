import path from "node:path";
import { z } from "zod";
import { snapshotSchema } from "../src/lib/perp-markets/snapshot-schema";
import { writeOrCheck } from "./generated-files";

const root = path.resolve(__dirname, "..");
const target = path.join(
  root,
  "harnesses/perp-markets/schema/snapshot.schema.json",
);

function isSingleRefAllOf(node: Record<string, unknown>): boolean {
  const { allOf, ...rest } = node;
  return (
    Object.keys(rest).length === 0 &&
    Array.isArray(allOf) &&
    allOf.length === 1
  );
}

function inlineSingleRefs(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(inlineSingleRefs);
  if (node === null || typeof node !== "object") return node;
  const record = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, inlineSingleRefs(value)]),
  );
  if (!isSingleRefAllOf(record)) return record;
  const [only] = record.allOf as unknown[];
  return only;
}

const schema = {
  ...(inlineSingleRefs(
    z.toJSONSchema(snapshotSchema, { target: "draft-7", io: "input" }),
  ) as object),
  title: "Snapshot",
};

writeOrCheck(
  [{ target, content: `${JSON.stringify(schema, null, 2)}\n` }],
  "pnpm contract:perp-markets",
);

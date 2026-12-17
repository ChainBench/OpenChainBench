import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { historySchema } from "./history-schema";

const golden = path.resolve(
  __dirname,
  "../../../harnesses/gains-stats/testdata/history.golden.json",
);

describe("gains-stats history contract", () => {
  test("the harness output parses with every field kept", () => {
    const raw = JSON.parse(readFileSync(golden, "utf8"));

    const history = historySchema.parse(raw);

    expect(raw).toEqual(history);
  });
});

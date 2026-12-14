import { mock } from "bun:test";
import * as nextServer from "next/server";

const pending: Promise<unknown>[] = [];

mock.module("next/server", () => ({
  ...nextServer,
  after: (task: Promise<unknown> | (() => Promise<unknown>)) => {
    pending.push(typeof task === "function" ? task() : task);
  },
}));

export async function settleAfter(): Promise<void> {
  await Promise.all(pending.splice(0));
}

import {
  afterAll,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { createXDays, xDays } from "@/lib/x-days";
import { DAY_MS, dateOf, exportOf, row } from "./x-file";

const dir = mkdtempSync(path.join(tmpdir(), "ocb-crm-x-page-"));
const file = path.join(dir, "x-days.json");
const store = createXDays(dir);
spyOn(xDays, "read").mockImplementation(store.read);
spyOn(xDays, "add").mockImplementation(store.add);
spyOn(xDays, "undo").mockImplementation(store.undo);
process.env.SNAPSHOT_DIR = dir;
process.env.CRM_PASSWORD = "correct horse battery staple";
process.env.CRM_SESSION_SECRET = "a-random-session-secret-for-tests";

let session: string | undefined;
mock.module("next/headers", () => ({
  cookies: async () => ({
    get: () => (session === undefined ? undefined : { value: session }),
  }),
}));
mock.module("next/cache", () => ({ revalidatePath: () => undefined }));

const { runXImport, runXUndo } = await import("@/app/x/actions");
const { default: XPage } = await import("@/app/x/page");
const { issueSession } = await import("@/lib/auth");

beforeEach(async () => {
  rmSync(file, { force: true });
  session = await issueSession();
});
afterAll(() => {
  mock.restore();
  rmSync(dir, { recursive: true });
});

function send(...rows: string[]) {
  const form = new FormData();
  form.set("file", new File([exportOf(...rows)], "x.csv"));
  return runXImport(form);
}

const render = async (query: { d?: string; m?: string } = {}) =>
  renderToStaticMarkup(await XPage({ searchParams: Promise.resolve(query) }));

const withGap = [
  row("Tue, Mar 10, 2026", 40, 2),
  row("Sun, Mar 8, 2026", 20, 1),
];

test.each([
  ["no session", undefined],
  ["a session that is not valid", "forged"],
])("with %s, the X actions refuse and write nothing", async (_, cookie) => {
  const refused = { kind: "failed", message: "Your session ended." };
  const valid = session;
  session = cookie;
  expect(await send(...withGap)).toMatchObject(refused);
  expect(existsSync(file)).toBe(false);
  session = valid;
  expect(await send(...withGap)).toMatchObject({ kind: "done" });
  session = cookie;
  expect(await runXUndo()).toMatchObject(refused);
  expect(await render()).toContain("Undo last import");
});

describe("the X page", () => {
  test.each([
    ["a count", {}],
    ["the rate", { m: "engagementRate" }],
  ])("a missing day has no value for %s", async (_, query) => {
    await send(...withGap);
    const html = await render(query);
    expect(html).toContain("no value on 5 days");
    expect(html).toMatch(
      /<td>Mon 9 Mar<\/td><td class="num"><span[^>]*> not imported</,
    );
  });

  test("the 30 day period is counted over 30 days", async () => {
    await send(...withGap);
    expect(await render({ d: "30" }))
      .toContain("Totals cover the 2 imported days of 30.");
  });

  test("an unreadable store is announced and blocks imports", async () => {
    writeFileSync(file, "{");
    const html = await render();
    expect(html).toContain("The stored X figures cannot be read.");
    expect(html).not.toContain("Import file");
  });

  test("a single day is counted in the singular", async () => {
    await send(row("Tue, Mar 10, 2026", 40));
    expect(await render())
      .toContain("Totals cover the only imported day of 7.");
    const last = Date.parse("2026-03-10");
    await send(...Array.from({ length: 13 }, (_, i) =>
      row(dateOf(last - i * DAY_MS), 1)));
    expect(await render()).toContain(
      "No comparison yet: 1 of the 14 days it needs is not imported.",
    );
  });
});

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { importXFile, undoXImport } from "@/app/x/import-action";
import { requestImport } from "@/app/x/import-request";
import { createXDays } from "@/lib/x-days";
import { MAX_FILE_BYTES, X_COUNTS } from "@/lib/x-export";
import { NOW, exportOf, row } from "./x-file";

const UNDO_NOTE =
  '"Undo last import" still applies to the import before this file.';

const HOUR = 3_600_000;
const EARLY = Date.parse("2026-03-10T10:00:00Z");
const LATE = Date.parse("2026-03-11T08:00:00Z");
const early = exportOf(
  row("Tue, Mar 10, 2026", 40),
  row("Mon, Mar 9, 2026", 300),
);
const late = exportOf(
  row("Tue, Mar 10, 2026", 95),
  row("Mon, Mar 9, 2026", 300),
  row("Sun, Mar 8, 2026", 20),
);

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ocb-crm-x-"));
  file = path.join(dir, "x-days.json");
});
afterEach(() => {
  chmodSync(dir, 0o700);
  rmSync(dir, { recursive: true });
});

const setup = ({ signedIn = true, now = NOW } = {}) => ({
  signedIn: async () => signedIn,
  days: createXDays(dir),
  refresh: () => undefined,
  now: () => now,
});

function send(text: string, downloadedAt?: number, over = {}) {
  const form = new FormData();
  form.set("file", new File([text], "account_overview_analytics (2).csv"));
  if (downloadedAt) form.set("downloadedAt", String(downloadedAt));
  return importXFile(form, setup(over));
}

async function stored() {
  const read = await createXDays(dir).read();
  if (read.kind !== "ready") throw new Error(read.kind);
  return read;
}

const impressions = async () =>
  Object.fromEntries(
    Object.entries((await stored()).days)
      .map(([day, { counts }]) => [day, counts.impressions]),
  );

describe("importing an account overview file", () => {
  test("a first import keeps every day and flags a partial one", async () => {
    const outcome = await send(early, EARLY);
    expect(outcome).toMatchObject({ kind: "done" });
    expect(outcome).toHaveProperty(
      "message",
      "Imported 2 days, 9 Mar to 10 Mar 2026: 2 new, 0 updated.",
    );
    expect(outcome).toHaveProperty(
      "advice",
      expect.stringContaining("10 Mar was not over"),
    );
    expect(await impressions()).toEqual({
      "2026-03-09": 300,
      "2026-03-10": 40,
    });
  });

  test("the same file again changes nothing", async () => {
    await send(early, EARLY);
    const before = readFileSync(file, "utf8");
    expect(await send(early, EARLY)).toMatchObject({
      kind: "unchanged",
      message: "No figure changed: 2 days, 9 Mar to 10 Mar 2026, " +
        "0 new, 0 updated.",
      advice: expect.stringContaining(UNDO_NOTE),
    });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  test("a later file corrects all 13 figures of a day", async () => {
    const dayOf = (first: number) => exportOf(
      `"Tue, Mar 10, 2026",${X_COUNTS.map((_, i) => first + i).join(",")}`,
    );
    await send(dayOf(1), EARLY);
    expect(await send(dayOf(101), LATE))
      .toHaveProperty("message", expect.stringContaining("0 new, 1 updated"));
    const { counts } = (await stored()).days["2026-03-10"];
    expect(Object.values(counts).toSorted((a, b) => a - b))
      .toEqual(X_COUNTS.map((_, i) => 101 + i));
  });

  test("the same figures downloaded after the day complete it", async () => {
    await send(early, EARLY);
    expect(await send(early, LATE))
      .toMatchObject({ kind: "unchanged", advice: UNDO_NOTE });
    expect((await stored()).days["2026-03-10"].downloadedAt).toBe(LATE);
    expect(await send(early, EARLY))
      .toMatchObject({ kind: "unchanged", advice: UNDO_NOTE });
  });

  test.each([
    ["older then newer", [[early, EARLY], [late, LATE]]],
    ["newer then older", [[late, LATE], [early, EARLY]]],
  ] as const)("the latest download wins, %s", async (_, files) => {
    for (const [text, at] of files) await send(text, at);
    expect(await impressions()).toEqual({
      "2026-03-08": 20,
      "2026-03-09": 300,
      "2026-03-10": 95,
    });
  });

  test("an older file says how many days it did not change", async () => {
    await send(late, LATE);
    expect(await send(early, EARLY)).toMatchObject({
      kind: "unchanged",
      advice: `${UNDO_NOTE} 1 day kept as already imported: those figures ` +
        "come from a file downloaded later than this one.",
    });
  });

  test.each([
    ["missing", undefined],
    ["in the future", NOW + 48 * HOUR],
  ])("with a download time %s, the import time counts", async (_, at) => {
    await send(early, at);
    await send(late, NOW + HOUR, { now: NOW + 2 * HOUR });
    expect((await impressions())["2026-03-10"]).toBe(95);
  });

  test("two imports at once both land", async () => {
    const shared = setup();
    const forms = [row("Sun, Mar 8, 2026", 1), row("Mon, Mar 9, 2026", 2)]
      .map((line) => {
        const form = new FormData();
        form.set("file", new File([exportOf(line)], "x.csv"));
        return form;
      });
    await Promise.all(forms.map((form) => importXFile(form, shared)));
    expect(await impressions()).toEqual({ "2026-03-08": 1, "2026-03-09": 2 });
  });
});

describe("a refused import", () => {
  test.each([
    ["a broken file", early.replace("300", "3.5"), {}],
    ["a file over the size limit", late + "\n".repeat(MAX_FILE_BYTES), {}],
    ["an import without a session", late, { signedIn: false }],
  ])("%s leaves the stored file as it was", async (_, text, over) => {
    await send(early, EARLY);
    const before = readFileSync(file, "utf8");
    expect(await send(text, LATE, over)).toMatchObject({ kind: "failed" });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  test("without a file, nothing is written", async () => {
    expect(await importXFile(new FormData(), setup()))
      .toMatchObject({ kind: "failed" });
    expect(existsSync(file)).toBe(false);
  });

  test("a failed write keeps the figures and leaves no draft", async () => {
    await send(early, EARLY);
    chmodSync(dir, 0o500);
    expect(await send(late, LATE)).toMatchObject({ kind: "failed" });
    expect(readdirSync(dir)).toEqual(["x-days.json"]);
    expect((await impressions())["2026-03-10"]).toBe(40);
  });

  test.each([
    ["cut", '{"days":{"2026-03-'],
    ["of another shape", '{"days":{"2026-03-09":{"impressions":1}}}'],
  ])("a stored file that is %s blocks changes", async (_, broken) => {
    writeFileSync(file, broken);
    expect(await createXDays(dir).read()).toEqual({ kind: "unreadable" });
    expect(await send(late, LATE)).toMatchObject({ kind: "failed" });
    expect(await undoXImport(setup())).toMatchObject({ kind: "failed" });
    expect(readFileSync(file, "utf8")).toBe(broken);
  });
});

describe("a store that fails", () => {
  test("a file that cannot be opened is not a missing one", async () => {
    mkdirSync(file);
    expect(await createXDays(dir).read()).toEqual({ kind: "unreadable" });
  });

  test.each([
    ["an undo", () => undoXImport(setup())],
    ["a new download of the same figures", () => send(early, LATE)],
  ])("%s that cannot be written is reported", async (_, change) => {
    await send(early, EARLY);
    const before = readFileSync(file, "utf8");
    chmodSync(dir, 0o500);
    expect(await change()).toMatchObject({ kind: "failed" });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

describe("the request of the import form", () => {
  const actions = (now = NOW) => ({
    importFile: (form: FormData) => importXFile(form, setup({ now })),
    undo: () => undoXImport(setup()),
  });
  const chosen = (text: string, lastModified: number) => {
    const form = new FormData();
    form.set("file", new File([text], "x.csv", { lastModified }));
    return { kind: "import", form } as const;
  };

  test("the date of the file decides which one is the latest", async () => {
    await requestImport(chosen(late, LATE), actions());
    await requestImport(chosen(early, EARLY), actions(NOW + HOUR));
    expect((await impressions())["2026-03-10"]).toBe(95);
  });

  test("a file over the size limit is refused before it is sent", async () => {
    const importFile = mock(actions().importFile);
    const big = chosen(late + "\n".repeat(MAX_FILE_BYTES), LATE);
    expect(await requestImport(big, { ...actions(), importFile }))
      .toMatchObject({ kind: "failed" });
    expect(importFile).not.toHaveBeenCalled();
  });

  test("an import without a file does not undo the last one", async () => {
    await send(early, EARLY);
    const empty = { kind: "import", form: new FormData() } as const;
    expect(await requestImport(empty, actions()))
      .toMatchObject({ kind: "failed" });
    expect(await stored()).toMatchObject({ canUndo: true });
  });

  test("a lost answer asks to reload before trying again", async () => {
    const undo = () => Promise.reject(new Error("offline"));
    expect(await requestImport({ kind: "undo" }, { ...actions(), undo }))
      .toMatchObject({
        kind: "failed",
        advice: expect.stringContaining("Reload this page"),
      });
  });
});

describe("undoing the last import", () => {
  test("undoing the first import leaves no figures", async () => {
    await send(early, EARLY);
    await undoXImport(setup());
    expect(await stored()).toEqual({
      kind: "ready",
      days: {},
      importedAt: null,
      canUndo: false,
    });
  });

  test("with no undo left, a repeated file does not mention it", async () => {
    await send(early, EARLY);
    await send(late, LATE);
    await undoXImport(setup());
    expect(await send(early, EARLY)).toMatchObject({
      kind: "unchanged",
      advice: expect.not.stringContaining("Undo last import"),
    });
  });

  test("it restores the figures and import time from before", async () => {
    await send(early, EARLY);
    const { days, importedAt } = await stored();
    await send(late, LATE, { now: NOW + HOUR });
    expect(await undoXImport(setup())).toMatchObject({ kind: "done" });
    expect(await stored()).toMatchObject({ importedAt, canUndo: false });
    expect((await stored()).days).toEqual(days);
    expect(await undoXImport(setup())).toMatchObject({ kind: "failed" });
  });

  test("a repeated file does not use up the undo", async () => {
    await send(early, EARLY);
    await send(late, LATE);
    await send(late, LATE);
    await undoXImport(setup());
    expect(await impressions()).toEqual({
      "2026-03-09": 300,
      "2026-03-10": 40,
    });
  });

  test("the wrong file downloaded again does not use it up", async () => {
    const wrong = exportOf(
      row("Tue, Mar 10, 2026", 7),
      row("Sat, Mar 7, 2026", 8),
    );
    await send(early, EARLY);
    const { days, importedAt } = await stored();
    await send(wrong, LATE, { now: LATE });
    expect(await send(wrong, NOW)).toMatchObject({
      kind: "unchanged",
      message: "No figure changed: 2 days, 7 Mar to 10 Mar 2026, " +
        "0 new, 0 updated.",
      advice: UNDO_NOTE,
    });
    expect(await stored()).toMatchObject({ importedAt: LATE, canUndo: true });
    await undoXImport(setup());
    expect(await stored())
      .toEqual({ kind: "ready", days, importedAt, canUndo: false });
  });

  test("without a session, nothing changes", async () => {
    await send(early, EARLY);
    const before = readFileSync(file, "utf8");
    expect(await undoXImport(setup({ signedIn: false })))
      .toMatchObject({ kind: "failed" });
    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

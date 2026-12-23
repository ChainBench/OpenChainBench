import { describe, expect, test } from "bun:test";
import { readXExport } from "@/lib/x-export";
import { DAY_MS, HEADER, NOW, dateOf, exportOf, row } from "./x-file";

const refusal = (text: string) => {
  const read = readXExport(text, NOW);
  return read.ok ? "accepted" : `${read.problem} ${read.advice}`;
};

describe("reading an account overview file", () => {
  test("every column lands under its own name", () => {
    const text = `${HEADER}\n` +
      '"Tue, Mar 10, 2026",120,3,9,4,5,6,7,8,10,11,12,13,14\r\n' +
      '"Mon, Mar 9, 2026",0,0,0,0,0,0,0,0,0,0,0,0,0\n';
    expect(readXExport(`\uFEFF${text}`, NOW)).toEqual({
      ok: true,
      ignored: [],
      days: [
        {
          day: "2026-03-10",
          counts: {
            impressions: 120,
            likes: 3,
            engagements: 9,
            bookmarks: 4,
            shares: 5,
            newFollows: 6,
            unfollows: 7,
            replies: 8,
            reposts: 10,
            profileVisits: 11,
            postsCreated: 12,
            videoViews: 13,
            mediaViews: 14,
          },
        },
        {
          day: "2026-03-09",
          counts: expect.objectContaining({ impressions: 0, mediaViews: 0 }),
        },
      ],
    });
  });

  test("a year of days up to today is accepted", () => {
    const rows = Array.from({ length: 365 }, (_, i) =>
      row(dateOf(NOW - i * DAY_MS), i));
    const read = readXExport(exportOf(...rows), NOW);
    expect(read).toHaveProperty("days.length", 365);
    expect(read).toHaveProperty("days.0.day", "2026-03-11");
  });

  test("columns are found by name, and an extra one is named", () => {
    const moved = exportOf(row("Tue, Mar 10, 2026", 120))
      .split("\n")
      .map((line, i) => `${i === 0 ? "Quotes" : "77"},${line}`)
      .join("\n");
    const read = readXExport(moved, NOW);
    expect(read).toMatchObject({
      ok: true,
      ignored: ["Quotes"],
      days: [{ day: "2026-03-10", counts: { impressions: 120 } }],
    });
  });

  test.each([
    ["a renamed column", HEADER.replace("Likes", "Hearts"), "Likes"],
    ["two missing columns", HEADER.replace(",Likes,Engagements", ""),
      "Likes, Engagements"],
    ["a translated header", HEADER.replace("New follows", "Nouveaux abonnés"),
      "New follows"],
  ])("%s is refused by name", (_, header, named) => {
    const text = exportOf(row("Tue, Mar 10, 2026", 1)).replace(HEADER, header);
    expect(refusal(text)).toContain(`missing: ${named}.`);
    expect(refusal(text)).toContain("Set X to English");
  });

  const good = row("Tue, Mar 10, 2026", 1);
  test.each([
    ["an impossible date", row("Mon, Feb 30, 2026", 1), "Line 3", "Feb 30"],
    ["a wrong weekday", row("Fri, Mar 9, 2026", 1), "Line 3", "Fri, Mar 9"],
    ["another date format", row("2026-03-09", 1), "Line 3", "2026-03-09"],
    ["a future day", row("Thu, Mar 12, 2026", 1), "Line 3", "in the future"],
    ["the same day twice", good, "Line 3", "already on line 2"],
    ["a fraction", row("Mon, Mar 9, 2026", "1.5"), "Line 3", '"1.5"'],
    ["a negative", row("Mon, Mar 9, 2026", "-1"), "Line 3", '"-1"'],
    ["an empty cell", row("Mon, Mar 9, 2026", ""), "Line 3", "Impressions"],
    ["a cut line", '"Mon, Mar 9, 2026",1,2', "Line 3", "found 3"],
    ["a thousands separator", row("Mon, Mar 9, 2026", "1,234"), "Line 3",
      "expected 14 values, found 15"],
    ["text after a quote", `"Mon, Mar 9, 2026"x${",1".repeat(13)}`,
      "Line 3", "quotes"],
  ])("%s is refused with its line", (_, bad, line, detail) => {
    const message = refusal(exportOf(good, bad, row("Sun, Mar 8, 2026", 1)));
    expect(message).toContain(line);
    expect(message).toContain(detail);
    expect(message).toContain("Nothing was imported");
  });

  test.each([
    ["an empty file", "", "missing: Date"],
    ["a header alone", HEADER, "no day"],
    ["a repeated column", `${HEADER},Likes\n`, "Likes appears twice"],
    ["401 days", exportOf(...Array.from({ length: 401 }, () => good)),
      "401 days"],
  ])("%s is refused", (_, text, detail) => {
    expect(refusal(text)).toContain(detail);
  });

  test("text quoted from the file is shortened", () => {
    const long = "z".repeat(5000);
    expect(refusal(exportOf(row(long, 1))).length).toBeLessThan(300);
  });
});

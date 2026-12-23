// @vitest-environment node
import { createRequire } from "node:module";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type JournalTw, journalProgress, prepareEntry, readJournal, stateOfDay, titleReader } from "./journal-core";
import { readUnwrittenNote, writeUnwrittenNote } from "../unwritten-note";

type BootedTw = JournalTw & { boot: { argv: string[]; boot(callback: () => void): void } };

const require = createRequire(import.meta.url);
const zone = process.env.TZ;
let tw: BootedTw;

const add = (fields: Record<string, unknown>) => tw.wiki.addTiddler(new tw.Tiddler(fields));
const days = () => Object.fromEntries(readJournal(tw).days);

beforeAll(async () => {
  tw = require("tiddlywiki").TiddlyWiki() as BootedTw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 10, 30), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
  process.env.TZ = zone;
  for (const title of tw.wiki.filterTiddlers("[all[tiddlers]!prefix[$:/core]!prefix[$:/boot]]")) {
    tw.wiki.deleteTiddler(title);
  }
});

describe("titleReader", () => {
  it.each([
    ["DDth MMM YYYY", "3rd December 2026"],
    ["YYYY-0MM-0DD", "2026-12-03"],
    ["mmm DDth, YYYY", "Dec 3rd, 2026"],
    ["DDD, DD MMM YYYY", "Thursday, 3 December 2026"],
    ["Diary (YY.MM.DD)", "Diary (26.12.3)"],
    ["[UTC]YYYY0MM0DD", "20261203"],
    ["YYYY-0MM-0DD 0hh:0mm", "2026-12-03 09:15"],
  ])("reads the day back from %s", (template, title) => {
    expect(titleReader(tw.utils, template)?.(title)).toBe("2026-12-03");
  });

  it("rejects other titles and dates that do not exist", () => {
    const read = titleReader(tw.utils, "DDth MMM YYYY");
    expect(read?.("Trip on 3rd December 2026")).toBeNull();
    expect(read?.("31st February 2026")).toBeNull();
  });

  it("does not read a template without a full date", () => {
    expect(titleReader(tw.utils, "MMM YYYY")).toBeNull();
    expect(titleReader(tw.utils, "Journal")).toBeNull();
  });

  it("does not read a template whose titles can mean two days, such as 2026111", () => {
    expect(titleReader(tw.utils, "YYYYMMDD")).toBeNull();
    expect(titleReader(tw.utils, "YYYYMM0DD")?.("2026103")).toBe("2026-01-03");
  });
});

describe("readJournal", () => {
  it("lists days newest first, by title rather than by when the note was made", () => {
    add({ title: "2nd December 2026", created: new Date(2026, 11, 20) });
    add({ title: "10th December 2026", created: new Date(2026, 11, 1) });
    add({ title: "Shopping", created: new Date(2026, 11, 5) });
    expect([...readJournal(tw).days]).toEqual([
      ["2026-12-10", ["10th December 2026"]],
      ["2026-12-02", ["2nd December 2026"]],
    ]);
  });

  it("counts a note with a journal tag on the day it was made, after that day's entry", () => {
    add({ title: "$:/config/NewJournal/Tags", text: "[[My diary]]" });
    add({ title: "A walk", tags: ["My diary"], created: new Date(2026, 11, 3, 23, 50) });
    add({ title: "3rd December 2026" });
    expect(days()).toEqual({ "2026-12-03": ["3rd December 2026", "A walk"] });
  });

  it("keeps entries whose title has no full date, by the day they were made", () => {
    add({ title: "$:/config/NewJournal/Title", text: "DDD DDth" });
    add({ title: "Thursday 3rd", created: new Date(2026, 11, 3, 9) });
    expect(days()).toEqual({ "2026-12-03": ["Thursday 3rd"] });
  });

  it("goes on with the titles of a Logseq folder", () => {
    add({ title: "Dec 21st, 2026" });
    add({ title: "Dec 22nd, 2026" });
    add({ title: "2026-12-24" });
    expect(Object.keys(days())).toEqual(["2026-12-24", "2026-12-22", "2026-12-21"]);
    expect(readJournal(tw).entryOf("2026-12-23")).toBe("Dec 23rd, 2026");
  });

  it("prefers someone's own title format for new entries", () => {
    add({ title: "Dec 21st, 2026" });
    add({ title: "$:/config/NewJournal/Title", text: "YYYY.0MM.0DD" });
    expect(readJournal(tw).entryOf("2026-12-23")).toBe("2026.12.23");
  });

  it.each(["America/Santiago", "Asia/Beirut", "Pacific/Kiritimati", "Pacific/Pago_Pago"])(
    "names and reads every day of a year in %s, daylight saving included",
    (timeZone) => {
      process.env.TZ = timeZone;
      const template = "[UTC]YYYY-0MM-0DD";
      add({ title: "$:/config/NewJournal/Title", text: template });
      const { entryOf } = readJournal(tw);
      const read = titleReader(tw.utils, template);
      for (let date = 1; date <= 365; date += 1) {
        const day = new Date(Date.UTC(2026, 0, date)).toISOString().slice(0, 10);
        expect(read?.(entryOf(day))).toBe(day);
      }
    },
  );
});

describe("entryOf", () => {
  it("finds today's entry under another known title format", () => {
    add({ title: "$:/config/NewJournal/Title", text: "YYYY.0MM.0DD" });
    add({ title: "2026-12-23" });
    expect(readJournal(tw).entryOf("2026-12-23")).toBe("2026-12-23");
  });

  it("puts the time in today's title only", () => {
    add({ title: "$:/config/NewJournal/Title", text: "YYYY-0MM-0DD 0hh:0mm" });
    const { entryOf } = readJournal(tw);
    expect(entryOf("2026-12-23")).toBe("2026-12-23 10:30");
    expect(entryOf("2026-12-22")).toBe("2026-12-22 12:00");
  });
});

describe("prepareEntry", () => {
  it("uses the configured title, tags and text", () => {
    add({ title: "$:/config/NewJournal/Tags", text: "[[My diary]] log" });
    add({ title: "$:/config/NewJournal/Text", text: "! Plan" });
    const journal = readJournal(tw);
    prepareEntry(tw, journal, "2026-12-24");
    expect(journal.entryOf("2026-12-24")).toBe("24th December 2026");
    expect(readUnwrittenNote(tw.wiki, "24th December 2026")).toMatchObject({
      text: "! Plan",
      tags: ["My diary", "log"],
    });
  });
  it("dates an entry for an earlier day to that day", () => {
    const journal = readJournal(tw);
    prepareEntry(tw, journal, "2026-12-20");
    prepareEntry(tw, journal, "2026-12-23");
    writeUnwrittenNote(tw, "20th December 2026", "Late, but written.");
    writeUnwrittenNote(tw, "23rd December 2026", "On time.");
    expect(tw.wiki.getTiddler("20th December 2026")?.fields.created).toEqual(new Date(2026, 11, 20, 12));
    expect(tw.wiki.getTiddler("20th December 2026")?.fields.modified).toEqual(new Date());
    expect(tw.wiki.getTiddler("23rd December 2026")?.fields.created).toEqual(new Date());
  });
});

describe("stateOfDay", () => {
  it("counts missed days only between the first entry and today", () => {
    add({ title: "20th December 2026" });
    const journal = readJournal(tw);
    const states = ["19", "20", "21", "23", "24"].map((day) => stateOfDay(journal, `2026-12-${day}`, "2026-12-23"));
    expect(states).toEqual(["before", "written", "missed", "today", "future"]);
  });

  it("has no missed days in a new journal", () => {
    expect(stateOfDay(readJournal(tw), "2026-12-22", "2026-12-23")).toBe("before");
  });

  it("shows today as written once it is", () => {
    add({ title: "23rd December 2026" });
    expect(stateOfDay(readJournal(tw), "2026-12-23", "2026-12-23")).toBe("written");
  });
});

describe("journalProgress", () => {
  const progress = (titles: string[], today = "2026-12-23") => {
    for (const title of titles) add({ title });
    return journalProgress(readJournal(tw), today);
  };

  it("counts the days in a row and the days of this month", () => {
    const titles = ["23rd December 2026", "22nd December 2026", "21st December 2026", "3rd December 2026"];
    expect(progress([...titles, "30th November 2026"])).toEqual({ streak: 3, month: 4 });
  });

  it("keeps the streak while today is not written yet", () => {
    expect(progress(["22nd December 2026", "21st December 2026"])).toEqual({ streak: 2, month: 2 });
  });

  it("ends the streak after a missed day and leaves out future days", () => {
    expect(progress(["21st December 2026", "24th December 2026"])).toEqual({ streak: 0, month: 1 });
  });

  it("counts across months and daylight saving changes", () => {
    process.env.TZ = "America/Santiago";
    const titles = ["7th September 2026", "6th September 2026", "5th September 2026", "4th September 2026"];
    expect(progress(titles, "2026-09-07")).toEqual({ streak: 4, month: 4 });
    expect(progress(["1st September 2026", "31st August 2026"], "2026-09-01")).toEqual({ streak: 2, month: 1 });
  });
});

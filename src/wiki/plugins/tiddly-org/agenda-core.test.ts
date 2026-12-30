import { describe, expect, it } from "vitest";

import { type AgendaEntry, buildAgenda, deadlineLabel, deadlineWarnings, entryLabel, startOfWeek } from "./agenda-core";
import { DEFAULT_TODO_SEQUENCE, type Fields, type RepeatUnit, shiftDate } from "./org-core";

const today = "2026-12-18";
const item = (title: string, fields: Fields) => ({ title, fields });
const opts = { start: today, days: 7, today, seq: DEFAULT_TODO_SEQUENCE };
const day = (agenda: ReturnType<typeof buildAgenda>, date: string) =>
  agenda.find((d) => d.date === date)?.entries.map((e: AgendaEntry) => `${e.kind}:${e.title}`) ?? [];

describe("buildAgenda", () => {
  it("returns one bucket per day in the range", () => {
    expect(buildAgenda([], opts).map((d) => d.date)).toEqual([
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
    ]);
  });

  it("places scheduled and deadline items on their dates", () => {
    const agenda = buildAgenda(
      [item("Call", { todo: "TODO", scheduled: "2026-12-19" }), item("Grant", { deadline: "2026-12-21" })],
      opts,
    );
    expect(day(agenda, "2026-12-19")).toEqual(["scheduled:Call"]);
    expect(day(agenda, "2026-12-21")).toEqual(["deadline:Grant"]);
  });

  it("carries overdue items to today and warns about upcoming deadlines", () => {
    const agenda = buildAgenda(
      [
        item("Late", { todo: "TODO", scheduled: "2026-12-10" }),
        item("Missed", { todo: "TODO", deadline: "2026-12-15" }),
        item("Soon", { todo: "TODO", deadline: "2026-12-20" }),
        item("Far", { todo: "TODO", deadline: "2027-02-01" }),
      ],
      opts,
    );
    const entries = agenda[0].entries;
    expect(entries.map((e) => `${e.kind}:${e.title}:${e.daysDelta}`)).toEqual([
      "deadline-overdue:Missed:-3",
      "scheduled-overdue:Late:-8",
      "deadline-upcoming:Soon:2",
    ]);
  });

  it("honours a deadline's own warning period", () => {
    const agenda = buildAgenda([item("Tax", { todo: "TODO", deadline: "2026-12-23 -2d" })], opts);
    expect(day(agenda, today)).toEqual([]);
    const later = buildAgenda([item("Tax", { todo: "TODO", deadline: "2026-12-23 -1w" })], opts);
    expect(day(later, today)).toEqual(["deadline-upcoming:Tax"]);
  });

  it("skips done items", () => {
    const agenda = buildAgenda(
      [
        item("Shipped", {
          todo: "DONE",
          scheduled: "2026-12-10",
          deadline: "2026-12-19",
        }),
      ],
      opts,
    );
    expect(agenda.flatMap((d) => d.entries)).toEqual([]);
  });

  it("shows each repeat occurrence in the range", () => {
    const agenda = buildAgenda([item("Standup", { todo: "TODO", scheduled: "2026-12-18T09:30 +2d" })], opts);
    expect(agenda.filter((d) => d.entries.length).map((d) => d.date)).toEqual([
      "2026-12-18",
      "2026-12-20",
      "2026-12-22",
      "2026-12-24",
    ]);
    expect(agenda[0].entries[0]).toMatchObject({
      kind: "scheduled",
      time: "09:30",
    });
  });

  it("counts repeats from the first date, keeping Org overflow but no drift", () => {
    const dates = (scheduled: string, start: string, days: number) =>
      buildAgenda([item("Rent", { scheduled })], { ...opts, start, days, today: "2020-01-01" })
        .filter((d) => d.entries.length)
        .map((d) => d.date);
    expect(dates("2026-01-31 +1m", "2026-01-31", 151)).toEqual([
      "2026-01-31",
      "2026-03-03",
      "2026-03-31",
      "2026-05-01",
      "2026-05-31",
    ]);
    expect(dates("2024-02-29 +1y", "2027-01-01", 500)).toEqual(["2027-03-01", "2028-02-29"]);
  });

  it("shows a missed repeating task, not a stateless note, as overdue on a repeat day", () => {
    const agenda = buildAgenda(
      [
        item("Rent", { todo: "TODO", deadline: "2026-12-04 +1w" }),
        item("Plants", { todo: "TODO", scheduled: "2026-12-08 +1d" }),
        item("New", { todo: "TODO", scheduled: `${today} +1w` }),
        item("Club", { scheduled: "2026-12-11 +1w" }),
      ],
      opts,
    );
    expect(agenda[0].entries.map((e) => `${e.kind}:${e.title}:${e.daysDelta}`)).toEqual([
      "deadline-overdue:Rent:-14",
      "scheduled-overdue:Plants:-10",
      "scheduled:Club:0",
      "scheduled:New:0",
    ]);
    expect(day(agenda, "2026-12-19")).toEqual(["scheduled:Plants"]);
  });

  it("sorts timed entries first, then by priority and title", () => {
    const agenda = buildAgenda(
      [
        item("b", { todo: "TODO", scheduled: today }),
        item("a", { todo: "TODO", scheduled: today }),
        item("urgent", { todo: "TODO", priority: "A", scheduled: today }),
        item("meeting", { scheduled: `${today}T14:00` }),
        item("early", { scheduled: `${today}T08:00` }),
      ],
      { ...opts, days: 1 },
    );
    expect(agenda[0].entries.map((e) => e.title)).toEqual(["early", "meeting", "urgent", "a", "b"]);
  });

  it("ignores unparseable dates", () => {
    expect(buildAgenda([item("x", { scheduled: "someday" })], opts).flatMap((d) => d.entries)).toEqual([]);
  });
});

describe("entryLabel", () => {
  const e = (kind: AgendaEntry["kind"], daysDelta = 0, time?: string): AgendaEntry => ({
    title: "x",
    kind,
    todo: "",
    priority: "",
    daysDelta,
    time,
  });

  it("says in full what each entry is due for", () => {
    expect(entryLabel(e("scheduled", 0, "09:30"))).toBe("09:30");
    expect(entryLabel(e("scheduled"))).toBe("Scheduled");
    expect(entryLabel(e("deadline"))).toBe("Deadline");
    expect(entryLabel(e("scheduled-overdue", -8))).toBe("Scheduled 8 days ago");
    expect(entryLabel(e("scheduled-overdue", -1))).toBe("Scheduled 1 day ago");
    expect(entryLabel(e("deadline-overdue", -3))).toBe("Overdue by 3 days");
    expect(entryLabel(e("deadline-overdue", -1))).toBe("Overdue by 1 day");
    expect(entryLabel(e("deadline-upcoming", 2))).toBe("Due in 2 days");
    expect(entryLabel(e("deadline-upcoming", 1))).toBe("Due tomorrow");
  });
});

describe("startOfWeek", () => {
  it("returns the Monday on or before the date", () => {
    expect(startOfWeek("2026-12-18")).toBe("2026-12-14");
    expect(startOfWeek("2026-12-14")).toBe("2026-12-14");
    expect(startOfWeek("2026-12-20")).toBe("2026-12-14");
  });
});

describe("deadlineWarnings", () => {
  const seq = DEFAULT_TODO_SEQUENCE;
  const items = [
    item("Overdue", { todo: "TODO", deadline: "2026-12-15" }),
    item("Due today", { deadline: "2026-12-18" }),
    item("In window", { todo: "TODO", deadline: "2026-12-28" }),
    item("Outside default window", { todo: "TODO", deadline: "2027-01-10" }),
    item("Short warning", { todo: "TODO", deadline: "2026-12-22 -3d" }),
    item("Short warning hit", { todo: "TODO", deadline: "2026-12-20 -3d" }),
    item("Scheduled only", { todo: "TODO", scheduled: "2026-12-18" }),
    item("Done", { todo: "DONE", deadline: "2026-12-18" }),
  ];

  it("lists overdue, due and warned deadlines, most urgent first", () => {
    expect(deadlineWarnings(items, today, seq).map((e) => `${e.daysDelta}:${e.title}`)).toEqual([
      "-3:Overdue",
      "0:Due today",
      "2:Short warning hit",
      "10:In window",
    ]);
  });

  it("honours a custom default warning period", () => {
    expect(deadlineWarnings(items, today, seq, 30).map((e) => e.title)).toContain("Outside default window");
  });
});

describe("old repeats", () => {
  const range = (start: string, days: number) => ({ start, days, today: "1900-01-01", seq: DEFAULT_TODO_SEQUENCE });
  const hits = (scheduled: string, start: string, days = 7) =>
    buildAgenda([item("x", { scheduled })], range(start, days))
      .filter((d) => d.entries.length > 0)
      .map((d) => d.date);
  const stepped = (first: string, value: number, unit: RepeatUnit, from: string, to: string) => {
    const out: string[] = [];
    let date = first;
    for (let n = 1; date <= to; n++) {
      if (date >= from) out.push(date);
      date = shiftDate(first, n * value, unit);
    }
    return out;
  };

  it("reaches today from a daily task older than 5000 days", () => {
    expect(hits("2000-01-01 +1d", "2026-12-21", 2)).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("shows an hourly repeat on its first date only", () => {
    expect(hits("2026-12-22 +1h", "2026-12-21")).toEqual(["2026-12-22"]);
    expect(hits("2000-01-01 +1h", "2026-12-21")).toEqual([]);
  });

  it("gives the same dates as stepping from the first one", () => {
    const starts = [
      "1999-12-31",
      "2000-01-29",
      "2000-01-31",
      "2000-02-29",
      "2023-03-31",
      "2024-02-29",
      "2026-12-24",
      "2028-07-15",
    ];
    const windows = ["1999-12-27", "2000-03-01", "2001-02-26", "2024-02-26", "2026-12-28", "2027-03-01", "2028-02-28"];
    const wrong: string[] = [];
    for (const unit of ["d", "w", "m", "y"] as const)
      for (const value of [1, 2, 3, 5, 11, 12, 13, 48, 400])
        for (const first of starts)
          for (const from of windows) {
            const to = shiftDate(from, 34, "d");
            const rule = `${first} +${value}${unit}`;
            if (`${hits(rule, from, 35)}` !== `${stepped(first, value, unit, from, to)}`)
              wrong.push(`${rule} @ ${from}`);
          }
    expect(wrong).toEqual([]);
  });
});

describe("deadlineLabel", () => {
  const entry = (daysDelta: number): AgendaEntry => ({
    title: "x",
    kind: "deadline",
    todo: "",
    priority: "",
    daysDelta,
  });
  it("says how far the deadline is from today", () => {
    expect([-2, -1, 0, 1, 5].map((d) => deadlineLabel(entry(d)))).toEqual([
      "Overdue by 2 days",
      "Overdue by 1 day",
      "Due today",
      "Due tomorrow",
      "Due in 5 days",
    ]);
  });
});

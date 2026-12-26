import { describe, expect, it } from "vitest";

import {
  advanceTimestamp,
  applyTodoState,
  cyclePriority,
  cycleTodo,
  DEFAULT_TODO_SEQUENCE,
  effectiveTodo,
  formatTimestamp,
  isDoneKeyword,
  parseTimestamp,
  parseTodoSequence,
} from "./org-core";

describe("parseTodoSequence", () => {
  it("splits active and done keywords on |", () => {
    expect(parseTodoSequence("TODO NEXT WAIT | DONE CANCELLED")).toEqual({
      active: ["TODO", "NEXT", "WAIT"],
      done: ["DONE", "CANCELLED"],
    });
  });

  it("treats the last keyword as done when there is no |", () => {
    expect(parseTodoSequence("TODO DOING FINISHED")).toEqual({
      active: ["TODO", "DOING"],
      done: ["FINISHED"],
    });
  });

  it("strips Org fast-access keys and logging flags", () => {
    expect(parseTodoSequence("TODO(t) WAIT(w@/!) | DONE(d!)")).toEqual({
      active: ["TODO", "WAIT"],
      done: ["DONE"],
    });
  });

  it("falls back to the default for empty input", () => {
    expect(parseTodoSequence("  ")).toEqual(DEFAULT_TODO_SEQUENCE);
  });
});

describe("keywords", () => {
  const seq = parseTodoSequence("TODO NEXT | DONE");

  it("knows done keywords", () => {
    expect(isDoneKeyword("DONE", seq)).toBe(true);
    expect(isDoneKeyword("NEXT", seq)).toBe(false);
  });

  it("cycles none → active → done → none", () => {
    expect(cycleTodo("", seq)).toBe("TODO");
    expect(cycleTodo("TODO", seq)).toBe("NEXT");
    expect(cycleTodo("NEXT", seq)).toBe("DONE");
    expect(cycleTodo("DONE", seq)).toBe("");
  });

  it("restarts the cycle from an unknown keyword", () => {
    expect(cycleTodo("LATER", seq)).toBe("TODO");
  });

  it("reads the legacy outline-done flag as DONE", () => {
    expect(effectiveTodo({ "outline-done": "yes" })).toBe("DONE");
    expect(effectiveTodo({ todo: "NEXT", "outline-done": "yes" })).toBe("NEXT");
    expect(effectiveTodo({})).toBe("");
  });
});

describe("cyclePriority", () => {
  it("cycles A → B → C → none → A", () => {
    expect(cyclePriority("")).toBe("A");
    expect(cyclePriority("A")).toBe("B");
    expect(cyclePriority("C")).toBe("");
  });
});

describe("parseTimestamp / formatTimestamp", () => {
  it("parses a date", () => {
    expect(parseTimestamp("2026-12-20")).toEqual({ date: "2026-12-20" });
  });

  it("parses a datetime with T or space", () => {
    expect(parseTimestamp("2026-12-20T09:05")).toEqual({
      date: "2026-12-20",
      time: "09:05",
    });
    expect(parseTimestamp("2026-12-20 9:05")).toEqual({
      date: "2026-12-20",
      time: "09:05",
    });
  });

  it("parses repeaters and warnings", () => {
    expect(parseTimestamp("2026-12-20 .+2d -3d")).toEqual({
      date: "2026-12-20",
      repeater: { kind: ".+", value: 2, unit: "d" },
      warning: { value: 3, unit: "d" },
    });
    expect(parseTimestamp("2026-12-20 ++1w")?.repeater).toEqual({
      kind: "++",
      value: 1,
      unit: "w",
    });
  });

  it("parses an Org timestamp with brackets and weekday", () => {
    expect(parseTimestamp("<2026-12-20 Sun 14:00 +1m>")).toEqual({
      date: "2026-12-20",
      time: "14:00",
      repeater: { kind: "+", value: 1, unit: "m" },
    });
  });

  it("rejects invalid input", () => {
    expect(parseTimestamp("")).toBeNull();
    expect(parseTimestamp("tomorrow")).toBeNull();
    expect(parseTimestamp("2026-02-30")).toBeNull();
    expect(parseTimestamp("2026-12-20 25:00")).toBeNull();
  });

  it("formats back to the field form", () => {
    expect(formatTimestamp(parseTimestamp("<2026-12-20 Sun 14:00 ++1w -2d>")!)).toBe("2026-12-20T14:00 ++1w -2d");
    expect(formatTimestamp({ date: "2026-12-20" })).toBe("2026-12-20");
  });
});

describe("repeater values", () => {
  it.each(["++0d", "+0w", ".+00m", "++10000d", "+999999999999y"])("rejects %s", (repeater) => {
    expect(parseTimestamp(`2026-12-01 ${repeater}`)).toBeNull();
  });

  it("accepts 1 to 9999", () => {
    expect(parseTimestamp("2026-12-01 ++1d")?.repeater?.value).toBe(1);
    expect(parseTimestamp("2026-12-01 +9999d")?.repeater?.value).toBe(9999);
  });
});

describe("advanceTimestamp", () => {
  const ts = (s: string) => parseTimestamp(s)!;

  it("returns null without a repeater", () => {
    expect(advanceTimestamp(ts("2026-12-20"), "2026-12-21T10:00")).toBeNull();
  });

  it("+ shifts once, even into the past", () => {
    expect(formatTimestamp(advanceTimestamp(ts("2026-11-01 +1w"), "2026-12-18T10:00")!)).toBe("2026-11-08 +1w");
  });

  it("++ shifts until the date is in the future", () => {
    expect(formatTimestamp(advanceTimestamp(ts("2026-11-01 ++1w"), "2026-12-18T10:00")!)).toBe("2026-12-20 ++1w");
  });

  it("++ shifts at least once", () => {
    expect(formatTimestamp(advanceTimestamp(ts("2026-12-25 ++1w"), "2026-12-18T10:00")!)).toBe("2027-01-01 ++1w");
  });

  it(".+ shifts from now and keeps the time of day", () => {
    expect(formatTimestamp(advanceTimestamp(ts("2026-11-01T07:30 .+2d"), "2026-12-18T22:00")!)).toBe(
      "2026-12-20T07:30 .+2d",
    );
  });

  it("handles hours, months and years like Emacs (day overflow rolls over)", () => {
    expect(formatTimestamp(advanceTimestamp(ts("2026-12-31T23:00 +2h"), "2026-12-01T00:00")!)).toBe(
      "2027-01-01T01:00 +2h",
    );
    expect(formatTimestamp(advanceTimestamp(ts("2027-01-31 +1m"), "2026-12-01T00:00")!)).toBe("2027-03-03 +1m");
    expect(formatTimestamp(advanceTimestamp(ts("2028-02-29 +1y"), "2026-12-01T00:00")!)).toBe("2029-03-01 +1y");
  });
});

describe("applyTodoState", () => {
  const seq = DEFAULT_TODO_SEQUENCE;
  const now = "2026-12-18T10:00";

  it("sets the keyword and stamps closed when entering a done state", () => {
    expect(applyTodoState({ todo: "TODO" }, "DONE", seq, now)).toEqual({
      todo: "DONE",
      closed: now,
    });
  });

  it("clears closed when leaving a done state", () => {
    expect(applyTodoState({ todo: "DONE", closed: now }, "TODO", seq, now)).toEqual({
      todo: "TODO",
      closed: undefined,
    });
  });

  it("removes the keyword when set to none", () => {
    expect(applyTodoState({ todo: "TODO" }, "", seq, now)).toEqual({
      todo: undefined,
    });
  });

  it("repeats instead of closing when a date has a repeater", () => {
    expect(
      applyTodoState(
        {
          todo: "NEXT",
          scheduled: "2026-12-17 +1d",
          deadline: "2026-12-20 ++1w -2d",
        },
        "DONE",
        seq,
        now,
      ),
    ).toEqual({
      todo: "TODO",
      scheduled: "2026-12-18 +1d",
      deadline: "2026-12-27 ++1w -2d",
      "last-repeat": now,
    });
  });

  it("does not repeat when moving between done states", () => {
    expect(applyTodoState({ todo: "DONE", scheduled: "2026-12-17 +1d" }, "CANCELLED", seq, now)).toEqual({
      todo: "CANCELLED",
    });
  });
});

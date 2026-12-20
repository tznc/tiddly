import { describe, expect, it } from "vitest";

import { DEFAULT_TODO_SEQUENCE } from "./org-core";
import {
  nextPriorityPatch,
  nextTodoPatch,
  readTodoSequence,
  toFloating,
} from "./todo-actions";

const now = "2026-12-18T10:00";

describe("toFloating", () => {
  it("formats local date and time without a zone", () => {
    expect(toFloating(new Date(2026, 0, 5, 7, 3))).toBe("2026-01-05T07:03");
  });
});

describe("readTodoSequence", () => {
  it("uses the config text, or the default when empty", () => {
    expect(readTodoSequence("TODO | DONE")).toEqual({
      active: ["TODO"],
      done: ["DONE"],
    });
    expect(readTodoSequence(undefined)).toEqual(DEFAULT_TODO_SEQUENCE);
  });
});

describe("nextTodoPatch", () => {
  const seq = DEFAULT_TODO_SEQUENCE;

  it("cycles to the next state when no target is given", () => {
    expect(nextTodoPatch({}, seq, now)).toEqual({ todo: "TODO" });
    expect(nextTodoPatch({ todo: "WAIT" }, seq, now)).toEqual({
      todo: "DONE",
      closed: now,
    });
  });

  it("sets an explicit target state", () => {
    expect(nextTodoPatch({ todo: "TODO" }, seq, now, "NEXT")).toEqual({
      todo: "NEXT",
    });
  });

  it("keeps the bullets done flag in sync for outline items", () => {
    expect(
      nextTodoPatch({ "outline-parent": "P", todo: "WAIT" }, seq, now),
    ).toEqual({
      todo: "DONE",
      closed: now,
      "outline-done": "yes",
    });
    expect(nextTodoPatch({ "outline-done": "yes" }, seq, now)).toEqual({
      todo: "CANCELLED",
      "outline-done": "yes",
    });
    expect(
      nextTodoPatch({ "outline-done": "yes", todo: "CANCELLED" }, seq, now),
    ).toEqual({
      todo: undefined,
      "outline-done": undefined,
    });
  });

  it("leaves the bullets flag alone on non-outline tiddlers", () => {
    expect(
      nextTodoPatch({ todo: "NEXT" }, seq, now, "DONE"),
    ).not.toHaveProperty("outline-done");
  });

  it("repeats a recurring task instead of closing it", () => {
    expect(
      nextTodoPatch(
        { todo: "TODO", scheduled: "2026-12-18 +1d" },
        seq,
        now,
        "DONE",
      ),
    ).toEqual({
      todo: "TODO",
      scheduled: "2026-12-19 +1d",
      "last-repeat": now,
    });
  });
});

describe("nextPriorityPatch", () => {
  it("cycles A → B → C → none", () => {
    expect(nextPriorityPatch({})).toEqual({ priority: "A" });
    expect(nextPriorityPatch({ priority: "C" })).toEqual({
      priority: undefined,
    });
  });
});

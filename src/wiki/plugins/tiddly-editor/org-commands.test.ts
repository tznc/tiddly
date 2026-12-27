import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TODO_SEQUENCE } from "../tiddly-org/org-core";
import { eraseUnwrittenNote, prepareUnwrittenNote, readUnwrittenNote, type UnwrittenNoteTw } from "../unwritten-note";
import { ORG_SLASH_IDS, orgCommandPatch, runOrgCommand } from "./org-commands";

const seq = DEFAULT_TODO_SEQUENCE;
const now = "2026-12-18T10:00";

describe("orgCommandPatch", () => {
  it("/todo sets the first active keyword, even from another state", () => {
    expect(orgCommandPatch("todo", {}, seq, now)).toEqual({ todo: "TODO" });
    expect(orgCommandPatch("todo", { todo: "DONE", closed: now }, seq, now)).toEqual({
      todo: "TODO",
      closed: undefined,
    });
  });

  it("cycle moves to the next state, as C-c C-t does", () => {
    expect(orgCommandPatch("cycle", { todo: "TODO" }, seq, now)).toEqual({
      todo: "NEXT",
    });
  });

  it("/priority cycles A → B → C → none", () => {
    expect(orgCommandPatch("priority", {}, seq, now)).toEqual({
      priority: "A",
    });
    expect(orgCommandPatch("priority", { priority: "C" }, seq, now)).toEqual({
      priority: undefined,
    });
  });

  it("/schedule and /deadline write the date in field form", () => {
    expect(orgCommandPatch("scheduled", {}, seq, now, "2026-12-20")).toEqual({
      scheduled: "2026-12-20",
    });
    expect(orgCommandPatch("deadline", {}, seq, now, "2026-12-24")).toEqual({
      deadline: "2026-12-24",
    });
  });

  it("keeps an existing time and repeater when only the date changes", () => {
    expect(orgCommandPatch("scheduled", { scheduled: "2026-12-20T09:00 +1w" }, seq, now, "2026-12-27")).toEqual({
      scheduled: "2026-12-27T09:00 +1w",
    });
  });

  it("clears the field for an empty date and ignores malformed dates", () => {
    expect(orgCommandPatch("deadline", { deadline: "2026-12-24" }, seq, now, "")).toEqual({ deadline: undefined });
    expect(orgCommandPatch("deadline", { deadline: "2026-12-24" }, seq, now, "24/12/2026")).toEqual({});
  });
});

describe("org slash items", () => {
  it("names the four commands", () => {
    expect(ORG_SLASH_IDS).toEqual(["todo", "schedule", "deadline", "priority"]);
  });
});

describe("runOrgCommand on a note that is not written yet", () => {
  afterEach(() => vi.unstubAllGlobals());
  const entry = { title: "Monday", text: "", tags: ["Journal"], type: "text/vnd.tiddlywiki" };
  const open = () => {
    const store = new Map<string, { fields: Record<string, unknown> }>();
    class Tiddler {
      fields: Record<string, unknown>;
      constructor(...parts: object[]) {
        this.fields = JSON.parse(JSON.stringify(Object.assign({}, ...parts)));
      }
    }
    const tw: UnwrittenNoteTw = {
      Tiddler: Tiddler as UnwrittenNoteTw["Tiddler"],
      wiki: {
        getTiddler: (title) => store.get(title),
        getTiddlerText: (title, fallback = "") => String(store.get(title)?.fields.text ?? fallback),
        addTiddler: (tiddler) => void store.set(String((tiddler as Tiddler).fields.title), tiddler as Tiddler),
        deleteTiddler: (title) => void store.delete(title),
      },
    };
    vi.stubGlobal("$tw", tw);
    prepareUnwrittenNote(tw, entry);
    return tw;
  };

  it("creates the note with the task, and keeps it when the typed command is taken out again", () => {
    for (const [command, date, field] of [
      ["todo", undefined, { todo: "TODO" }],
      ["deadline", "2026-12-24", { deadline: "2026-12-24" }],
    ] as const) {
      const tw = open();
      runOrgCommand("Monday", command, date);
      expect(tw.wiki.getTiddler("Monday")?.fields).toMatchObject({ ...entry, ...field });
      expect(eraseUnwrittenNote(tw, entry, "")).toBe(false);
      expect(tw.wiki.getTiddler("Monday")).toBeDefined();
    }
  });

  it("creates nothing when the date box is cleared", () => {
    const tw = open();
    runOrgCommand("Monday", "deadline", "");
    expect(tw.wiki.getTiddler("Monday")).toBeUndefined();
    expect(readUnwrittenNote(tw.wiki, "Monday")).toEqual(entry);
  });
});

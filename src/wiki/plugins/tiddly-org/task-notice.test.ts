import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NOTICE_EVENT, type Notice } from "../lib/notice";
import type { Fields } from "./org-core";
import { clearTaskPatch } from "./org-commands";
import { nextTodoPatch, readTodoSequence } from "./todo-actions";
import { showTaskNotice } from "./task-notice";

const NOW = "2026-12-20T09:00";
const seq = readTodoSequence("");
let note: Fields | undefined;
let notices: Notice[];
const heard = (event: Event) => notices.push((event as CustomEvent<Notice>).detail);

beforeEach(() => {
  notices = [];
  window.addEventListener(NOTICE_EVENT, heard);
  vi.stubGlobal("$tw", {
    Tiddler: class {
      fields: Fields;
      constructor(old: { fields: Fields }, patch: Fields) {
        this.fields = Object.fromEntries(
          Object.entries({ ...old.fields, ...patch }).filter(([, v]) => v !== undefined),
        );
      }
    },
    wiki: {
      getTiddler: () => note && { fields: note },
      getTiddlerText: () => undefined,
      addTiddler: (tiddler: { fields: Fields }) => (note = tiddler.fields),
    },
    rootWidget: { dispatchEvent: () => {} },
  });
});
afterEach(() => {
  window.removeEventListener(NOTICE_EVENT, heard);
  vi.unstubAllGlobals();
});

const change = (before: Fields, patch: Fields, cleared = false) => {
  note = Object.fromEntries(Object.entries({ ...before, ...patch }).filter(([, value]) => value !== undefined));
  showTaskNotice("Task", before, cleared);
  return notices[0];
};

it("offers Undo for a finished task, and keeps what was typed since", () => {
  const before = { title: "Task", text: "a", todo: "NEXT", deadline: "2026-12-20", "outline-done": "" };
  const notice = change(before, nextTodoPatch(before, seq, NOW, "DONE"));
  expect(notice).toMatchObject({ text: "Marked done", action: { label: "Undo" } });
  note = { ...note, text: "a, b" };
  notice.action!.run();
  expect(note).toEqual({ ...before, text: "a, b" });
});

it("says when a repeating task comes back, and Undo returns its date", () => {
  const before = { title: "Task", todo: "TODO", scheduled: "2026-12-20 +1w", deadline: "2027-01-03 +1w" };
  const notice = change(before, nextTodoPatch(before, seq, NOW, "DONE"));
  expect(notice.text).toMatch(/^Done\. Next: .*27/);
  notice.action!.run();
  expect(note).toEqual(before);
});

it("offers Undo for a cleared task", () => {
  const before = { title: "Task", todo: "TODO", priority: "A", scheduled: "2026-12-20" };
  const notice = change(before, clearTaskPatch(before), true);
  expect(notice.text).toBe("Removed task and dates");
  notice.action!.run();
  expect(note).toEqual(before);
});

it("unticks a cleared outline item, and Undo ticks it again", () => {
  const before = { title: "Task", todo: "DONE", closed: NOW, "outline-done": "yes" };
  const notice = change(before, clearTaskPatch(before), true);
  expect(note).toEqual({ title: "Task" });
  notice.action!.run();
  expect(note).toEqual(before);
});

it("says nothing for any other change, and Undo does not bring a deleted note back", () => {
  change({ todo: "TODO" }, { todo: "NEXT" });
  change({ todo: "TODO", scheduled: "2026-12-20" }, { scheduled: "2026-12-21" });
  change({ todo: "DONE", closed: NOW }, { todo: undefined, closed: undefined });
  expect(notices).toEqual([]);
  change({ todo: "TODO" }, { todo: "DONE" });
  note = undefined;
  notices[0].action!.run();
  expect(note).toBeUndefined();
});

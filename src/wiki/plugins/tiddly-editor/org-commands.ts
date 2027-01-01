/**
 * Org task commands for the block editor: `/todo`, `/schedule`, `/deadline`,
 * `/priority` and Mod-Shift-T. They edit the tiddler's fields, never its body.
 */
import { Extension, type Editor as TiptapEditor } from "@tiptap/core";
import { CalendarClock, CalendarDays, Flag, SquareCheck } from "lucide";

import type { FieldPatch, Fields, TodoSequence } from "../tiddly-org/org-core";
import {
  nextPriorityPatch,
  nextTodoPatch,
  readTodoSequence,
  toFloating,
  TODO_KEYWORDS_CONFIG,
} from "../tiddly-org/todo-actions";
import { showTaskNotice } from "../tiddly-org/task-notice";
import { readUnwrittenNote, writeUnwrittenNote } from "../unwritten-note";
import { mountDatePicker } from "./date-picker";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Fields } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

export type OrgCommand = "todo" | "cycle" | "priority" | "scheduled" | "deadline";

const DATE = /^\d{4}-\d{2}-\d{2}/;

export const orgCommandPatch = (
  command: OrgCommand,
  fields: Fields,
  seq: TodoSequence,
  now: string,
  date?: string,
): FieldPatch => {
  if (command === "todo") return nextTodoPatch(fields, seq, now, seq.active[0]);
  if (command === "cycle") return nextTodoPatch(fields, seq, now);
  if (command === "priority") return nextPriorityPatch(fields);
  if (!date) return { [command]: undefined };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return {};
  // Swap only the date, so a time or repeater already on the field survives.
  const current = typeof fields[command] === "string" ? (fields[command] as string) : "";
  return { [command]: DATE.test(current) ? current.replace(DATE, date) : date };
};

export const runOrgCommand = (title: string, command: OrgCommand, date?: string): void => {
  const tiddler = $tw.wiki.getTiddler(title);
  const fields = tiddler?.fields ?? readUnwrittenNote($tw.wiki, title);
  if (!fields) return;
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  const patch = orgCommandPatch(command, fields, seq, toFloating(new Date()), date);
  if (tiddler) {
    $tw.wiki.addTiddler(new $tw.Tiddler(tiddler.fields, patch));
    showTaskNotice(title, tiddler.fields);
  }
  // A blank journal day has no note yet. Clearing a date there must not make one.
  else if (Object.values(patch).some((value) => value !== undefined))
    writeUnwrittenNote($tw, title, String(fields.text ?? ""), patch);
};

let closeDatePicker = () => {};

/** A calendar at the cursor. Choosing a day writes the field, Clear removes it. */
export const openDatePicker = (
  at: { left: number; top: number; bottom: number },
  title: string,
  field: "scheduled" | "deadline",
  done: () => void,
): void => {
  closeDatePicker();
  const day = DATE.exec(String($tw.wiki.getTiddler(title)?.fields[field] ?? ""))?.[0];
  const unmount = mountDatePicker({
    at,
    label: field === "deadline" ? "Deadline" : "Scheduled",
    selected: day ? new Date(`${day}T00:00`) : undefined,
    onPick: (date) => {
      runOrgCommand(title, field, date);
      closeDatePicker();
      done();
    },
    onClose: (leave) => {
      closeDatePicker();
      if (!leave) done();
    },
  });
  closeDatePicker = () => {
    closeDatePicker = () => {};
    unmount();
  };
};

export const ORG_SLASH_IDS = ["todo", "schedule", "deadline", "priority"] as const;
type OrgSlashId = (typeof ORG_SLASH_IDS)[number];

export const orgSlashItems = (title: string) => {
  const titles: Record<OrgSlashId, string> = {
    todo: "Make this note a TODO",
    schedule: "Schedule…",
    deadline: "Set deadline…",
    priority: "Cycle priority",
  };
  const icons = { todo: SquareCheck, schedule: CalendarDays, deadline: CalendarClock, priority: Flag };
  return ORG_SLASH_IDS.map((id) => ({
    id,
    icon: icons[id],
    title: titles[id],
    run: (editor: TiptapEditor, range: { from: number; to: number }) => {
      editor.chain().focus().deleteRange(range).run();
      if (id === "schedule" || id === "deadline") {
        const at = editor.view.coordsAtPos(editor.state.selection.from);
        openDatePicker(at, title, id === "schedule" ? "scheduled" : "deadline", () => editor.commands.focus());
      } else {
        runOrgCommand(title, id);
      }
    },
  }));
};

/** Mod-Shift-T cycles the task state, like Org's C-c C-t. */
export const createOrgShortcutExtension = (title: string) =>
  Extension.create({
    name: "orgShortcuts",
    addKeyboardShortcuts() {
      return {
        "Mod-Shift-t": () => {
          runOrgCommand(title, "cycle");
          return true;
        },
      };
    },
  });

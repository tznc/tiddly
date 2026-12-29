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

/** A small date popover at the cursor; Set writes the field, Clear removes it. */
export const openDatePicker = (
  at: { left: number; top: number; bottom: number },
  title: string,
  field: "scheduled" | "deadline",
  done: () => void,
): void => {
  closeDatePicker();
  const current = String($tw.wiki.getTiddler(title)?.fields[field] ?? "");
  const form = document.createElement("form");
  form.className =
    "tiddly-org-date-picker fixed z-[9999] flex items-center gap-1 rounded-[10px] border border-border bg-popover p-1.5 text-[13px] shadow-lg";
  const name = document.createElement("span");
  name.className = "px-1 text-muted-foreground";
  name.textContent = field === "deadline" ? "Deadline" : "Scheduled";
  form.setAttribute("aria-label", name.textContent);
  const input = document.createElement("input");
  input.type = "date";
  input.setAttribute("aria-label", field === "deadline" ? "Deadline date" : "Scheduled date");
  input.value = DATE.exec(current)?.[0] ?? toFloating(new Date()).slice(0, 10);
  input.className = "pointer-coarse:min-h-[44px]";
  const button = (label: string) => {
    const el = document.createElement("button");
    el.type = label === "Set" ? "submit" : "button";
    el.textContent = label;
    el.className =
      "cursor-pointer rounded-[6px] border border-border bg-transparent px-2 py-0.5 pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]";
    return el;
  };
  const set = button("Set");
  const clear = button("Clear");
  // Left open, it would change this note while another one shows.
  const pressed = (event: Event) => {
    if (!form.contains(event.target as Node)) closeDatePicker();
  };
  closeDatePicker = () => {
    document.removeEventListener("pointerdown", pressed, true);
    closeDatePicker = () => {};
    form.remove();
  };
  document.addEventListener("pointerdown", pressed, true);
  form.addEventListener("focusout", ({ relatedTarget }) => {
    if (relatedTarget && !form.contains(relatedTarget as Node)) closeDatePicker();
  });
  const close = (date?: string) => {
    if (date !== undefined) runOrgCommand(title, field, date);
    closeDatePicker();
    done();
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    close(input.value);
  });
  clear.addEventListener("click", () => close(""));
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  form.append(name, input, set, clear);
  document.body.appendChild(form);
  const below = at.bottom + 6;
  const fits = below + form.offsetHeight <= window.innerHeight;
  form.style.top = `${fits ? below : Math.max(8, at.top - 6 - form.offsetHeight)}px`;
  form.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - form.offsetWidth - 8))}px`;
  input.focus();
};

export const ORG_SLASH_IDS = ["todo", "schedule", "deadline", "priority"] as const;
type OrgSlashId = (typeof ORG_SLASH_IDS)[number];

export const orgSlashItems = (title: string) => {
  const titles: Record<OrgSlashId, string> = {
    todo: "TODO",
    schedule: "Schedule",
    deadline: "Deadline",
    priority: "Priority",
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

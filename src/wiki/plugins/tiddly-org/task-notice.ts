/** Says that a task was finished or cleared, with an Undo. */
import { showNotice } from "../lib/notice";
import {
  DEADLINE_FIELD,
  effectiveTodo,
  type Fields,
  isDoneKeyword,
  LAST_REPEAT_FIELD,
  SCHEDULED_FIELD,
} from "./org-core";
import { readTodoSequence, TODO_KEYWORDS_CONFIG } from "./todo-actions";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Fields } | undefined;
    getTiddlerText(title: string): string | undefined;
    addTiddler(tiddler: unknown): void;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

/** `dates` are the new dates of a task that repeats, else empty. */
export const doneText = (dates: unknown[]): string => {
  const next = dates.map((date) => String(date ?? "").slice(0, 10)).filter(Boolean);
  if (next.length === 0) return "Marked done";
  const day = new Date(`${next.sort()[0]}T12:00Z`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return `Done. Next: ${day}`;
};

/** Call after a change of the task on note `title`; `before` holds its fields from before the change. */
export const showTaskNotice = (title: string, before: Fields, cleared = false): void => {
  const after = $tw.wiki.getTiddler(title)?.fields;
  if (!after) return;
  const changed = Object.keys({ ...before, ...after }).filter((name) => String(before[name]) !== String(after[name]));
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  const isDone = (fields: Fields) => isDoneKeyword(effectiveTodo(fields), seq);
  const repeated = !cleared && changed.includes(LAST_REPEAT_FIELD);
  if (!cleared && !repeated && (isDone(before) || !isDone(after))) return;
  const dates = [SCHEDULED_FIELD, DEADLINE_FIELD].filter((name) => repeated && changed.includes(name));
  const undo = () => {
    const latest = $tw.wiki.getTiddler(title);
    if (!latest) return;
    const old = Object.fromEntries(changed.filter((name) => name !== "modified").map((name) => [name, before[name]]));
    $tw.wiki.addTiddler(new $tw.Tiddler(latest, old));
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  };
  const text = cleared ? "Removed task and dates" : doneText(dates.map((name) => after[name]));
  showNotice({ text, action: { label: "Undo", run: undo } });
};

/**
 * Org statistics cookies (`[2/5]`, `[40%]`). Pure: the `<$org-cookie>` widget
 * in index.ts reads the tiddler and its outline children and renders these.
 */
import { effectiveTodo, isDoneKeyword, type Fields, type TodoSequence } from "./org-core";

export type Progress = { done: number; total: number };
export type CookieKind = "/" | "%";

// A list item (Markdown `-`/`+`/`*`/`1.`, wikitext `*`/`#` runs) opening with a box, after Org's `[@5]` if any.
const CHECKBOX_LINE = /^\s*(?:[-+]|[*#]+|\d+[.)])\s+(?:\[@(?:start:)?(?:\d+|[A-Za-z])\]\s+)?\[([ xX-])\]/;
const FENCE = /^\s*(```|~~~)/;

export const countCheckboxes = (text: string | undefined): Progress => {
  const progress = { done: 0, total: 0 };
  let inFence = false;
  for (const line of (text ?? "").split("\n")) {
    if (FENCE.test(line)) inFence = !inFence;
    if (inFence) continue;
    const match = CHECKBOX_LINE.exec(line);
    if (!match) continue;
    progress.total += 1;
    if (match[1] === "x" || match[1] === "X") progress.done += 1;
  }
  return progress;
};

/**
 * Outline children are checkbox items, so each counts; the cookie only
 * appears once some child carries a task state.
 */
export const childProgress = (children: Fields[], seq: TodoSequence): Progress => {
  const states = children.map(effectiveTodo);
  if (!states.some(Boolean)) return { done: 0, total: 0 };
  const done = states.filter((todo) => isDoneKeyword(todo, seq)).length;
  return { done, total: children.length };
};

/** Checkboxes in the body win; without any, the cookie counts outline children. */
export const progressFor = (text: string | undefined, children: Fields[], seq: TodoSequence): Progress => {
  const boxes = countCheckboxes(text);
  return boxes.total > 0 ? boxes : childProgress(children, seq);
};

const COOKIE = /\[(\d*%|\d*\/\d*)\]/;

/** The first cookie typed in the title, then the text, picks the format. */
export const cookieKind = (title: string, text: string | undefined): CookieKind => {
  const match = COOKIE.exec(title) ?? COOKIE.exec(text ?? "");
  return match?.[1].endsWith("%") ? "%" : "/";
};

export const formatCookie = (progress: Progress, kind: CookieKind): string => {
  if (kind === "/") return `[${progress.done}/${progress.total}]`;
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  return `[${percent}%]`;
};

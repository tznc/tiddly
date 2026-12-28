/**
 * What an `.org` file says about itself, for the preview: its `#+MACRO:` and `#+AUTHOR:` lines and
 * the progress of its headings. Pure, over the orga AST; `org-parser.ts` renders the results, and
 * the note is never rewritten.
 */
import { type CookieKind, formatCookie, type Progress } from "./cookies";

export interface OrgNode {
  type: string;
  children?: OrgNode[];
  position?: { start: { offset: number }; end: { offset: number } };
  [key: string]: unknown;
}

/** `#+MACRO: name body` and `#+AUTHOR: name` lines, outside blocks. A later line wins. */
export const fileMacros = (document: OrgNode): Map<string, string> => {
  const macros = new Map<string, string>();
  let author: string | undefined;
  const walk = (node: OrgNode) => {
    if (node.type === "block") return;
    if (node.type === "keyword") {
      const key = String(node.key).toUpperCase();
      const value = String(node.value).trim();
      if (key === "AUTHOR") author = value;
      const macro = key === "MACRO" ? /^([A-Za-z][\w-]*)(?:\s+(.*))?$/.exec(value) : null;
      if (macro) macros.set(macro[1], macro[2] ?? "");
    }
    node.children?.forEach(walk);
  };
  walk(document);
  if (author !== undefined && !macros.has("author")) macros.set("author", author);
  return macros;
};

export const isDoneState = (todo: OrgNode): boolean =>
  ["DONE", "CANCELLED", "CANCELED"].includes(todo.keyword as string) || todo.actionable === false;

// A list counter, "[@5]" or "[@c]", and the box that may follow it. orga reads both as text.
export const COUNTER_COOKIE = /^\[@(?:start:)?(\d+|[A-Za-z])\](?:[ \t]+\[([ xX-])\])?(?:[ \t]+|$)/;

/** As Org counts: the direct subheadings that have a state, else the section's top-level boxes. */
export const sectionProgress = (section: OrgNode, raw: (node: OrgNode) => string): Progress => {
  const children = section.children ?? [];
  const states = children
    .filter((child) => child.type === "section")
    .flatMap((child) => child.children?.find((n) => n.type === "headline")?.children ?? [])
    .filter((n) => n.type === "todo");
  if (states.length) return { done: states.filter(isDoneState).length, total: states.length };
  // True for each ticked box, false for each other one.
  const boxes = children
    .filter((child) => child.type === "list")
    .flatMap((list) => list.children ?? [])
    .flatMap((item) => {
      const box = item.children?.find((n) => n.type === "list.item.checkbox");
      // orga calls "[-]", half done, checked.
      if (box) return !!box.checked && !raw(box).includes("-");
      const words = item.children?.find((n) => n.type === "text" || n.type === "list.item.tag");
      const mark = COUNTER_COOKIE.exec((words?.value as string | undefined) ?? "")?.[2];
      return mark === undefined ? [] : mark.toLowerCase() === "x";
    });
  return { done: boxes.filter(Boolean).length, total: boxes.length };
};

/** Fills `[/]` and `[%]`. With nothing to count, numbers typed by hand stay as they are. */
export const fillCookies = (text: string, progress: Progress): string =>
  text.replace(/\[(\d*%|\d*\/\d*)\]/g, (cookie, inner: string) => {
    const kind: CookieKind = inner.endsWith("%") ? "%" : "/";
    return progress.total || !/\d/.test(inner) ? formatCookie(progress, kind) : cookie;
  });

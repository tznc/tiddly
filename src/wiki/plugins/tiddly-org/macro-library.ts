/**
 * Pure helpers behind the built-in Org macros (`macros/tiddlers`): strftime
 * formats, inherited properties and `n` counters. The `org-macro-value`
 * widget in `macro-widget.ts` calls these at render time.
 */
import { splitMacroArgs } from "./macros-core";

const STRFTIME: Record<string, string> = {
  Y: "YYYY",
  y: "YY",
  m: "0MM",
  d: "0DD",
  e: "DD",
  H: "0hh",
  I: "0hh12",
  M: "0mm",
  S: "0ss",
  p: "AM",
  A: "dddd",
  a: "ddd",
  B: "MMM",
  b: "mmm",
  F: "YYYY-0MM-0DD",
  R: "0hh:0mm",
  T: "0hh:0mm:0ss",
  "%": "%",
};

/**
 * Org formats are strftime; a format with no `%` is taken as TW DateFormat
 * already. Literal letters get a `\` so TW does not read them as tokens.
 */
export const strftimeToTw = (
  format: string,
  fallback = "YYYY-0MM-0DD",
): string => {
  if (!format.trim()) return fallback;
  if (!format.includes("%")) return format;
  return format.replace(
    /%(.)|([A-Za-z\\])/g,
    (whole, token?: string, literal?: string) =>
      token !== undefined
        ? (STRFTIME[token] ?? whole.replace(/[A-Za-z]/g, "\\$&"))
        : `\\${literal}`,
  );
};

/** Field `name` on `title`, else on the nearest `outline-parent` ancestor that has it. */
export const inheritedField = (
  get: (title: string) => Record<string, unknown> | undefined,
  title: string,
  name: string,
): string => {
  const seen = new Set<string>();
  for (let current = title; current && !seen.has(current); ) {
    seen.add(current);
    const fields = get(current);
    const value = fields?.[name];
    if (value !== undefined && value !== "") return String(value);
    current = String(fields?.["outline-parent"] ?? "");
  }
  return "";
};

const COUNTER_CALL = /\{\{\{\s*n(?:\(([\s\S]*?)\))?\s*\}\}\}/g;

/**
 * Value printed by the `{{{n(NAME,ACTION)}}}` call at `position` in `text`.
 * Org rules: each call adds one and prints; `-` prints without adding; a
 * number sets the counter to it.
 */
export const counterAt = (text: string, position: number): string => {
  const counters = new Map<string, number>();
  let value = 0;
  for (const match of text.matchAll(COUNTER_CALL)) {
    if ((match.index ?? 0) > position) break;
    const [name = "", action = ""] = splitMacroArgs(match[1]);
    const current = counters.get(name) ?? 0;
    value =
      action === "-"
        ? current
        : /^\d+$/.test(action)
          ? Number(action)
          : current + 1;
    counters.set(name, value);
  }
  return String(value);
};

export const isEvalMacro = (body: string): boolean => /^\s*\(eval\b/.test(body);

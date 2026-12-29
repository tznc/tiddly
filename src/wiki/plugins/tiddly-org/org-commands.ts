/** Pure helpers behind the Org commands in the Cmd+K palette. */
import {
  CLOSED_FIELD,
  DEADLINE_FIELD,
  type FieldPatch,
  type Fields,
  formatTimestamp,
  LAST_REPEAT_FIELD,
  OUTLINE_DONE_FIELD,
  parseTimestamp,
  PRIORITY_FIELD,
  SCHEDULED_FIELD,
  shiftDate,
  TODO_FIELD,
  type TodoSequence,
} from "./org-core";

type Option = { label: string; value: string };

const RELATIVE_RE = /^(today|\.|tomorrow|\+(\d+)([dwmy]))(?:\s+(.*))?$/i;

/**
 * Field form for what the user typed: an Org/field timestamp, or a shortcut
 * like Org's date prompt (`today`, `.`, `tomorrow`, `+3d`, `+2w 10:00`).
 */
export const resolveDateInput = (input: string, today: string): string | null => {
  const text = input.trim();
  const m = RELATIVE_RE.exec(text);
  let candidate = text;
  if (m) {
    const word = m[1].toLowerCase();
    const base =
      word === "tomorrow"
        ? shiftDate(today, 1, "d")
        : m[2]
          ? shiftDate(today, Number(m[2]), m[3].toLowerCase() as "d")
          : today;
    candidate = m[4] ? `${base} ${m[4]}` : base;
  }
  const ts = parseTimestamp(candidate);
  return ts ? formatTimestamp(ts) : null;
};

/** A bare date moves the current value: its time, repeater and warning stay. */
const moveTo = (value: string, current: string): string => {
  const ts = parseTimestamp(current);
  return ts && /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatTimestamp({ ...ts, date: value }) : value;
};

/** What the date commands accept, for text they cannot read. */
export const dateHint = (today: string): string => `Type a date like ${shiftDate(today, 7, "d")}, tomorrow or +3d.`;

/** Choices for "Schedule…" / "Set deadline…"; value "" removes the field. */
export const dateOptions = (query: string, today: string, current: string): Option[] => {
  if (query.trim()) {
    const typed = resolveDateInput(query, today);
    if (!typed) return [];
    const value = moveTo(typed, current);
    return [{ label: `Set to ${value}`, value }];
  }
  const quick: Option[] = [
    ["Today", 0],
    ["Tomorrow", 1],
    ["Next week", 7],
  ].map(([label, days]) => {
    const date = shiftDate(today, days as number, "d");
    return { label: `${label} (${date})`, value: moveTo(date, current) };
  });
  return current ? [...quick, { label: "Remove", value: "" }] : quick;
};

/** Keywords for "Set task state…", plus "None" to drop the keyword. */
export const keywordOptions = (seq: TodoSequence, query: string): Option[] => {
  const needle = query.trim().toLowerCase();
  return [...[...seq.active, ...seq.done].map((k) => ({ label: k, value: k })), { label: "None", value: "" }].filter(
    (o) => o.label.toLowerCase().startsWith(needle),
  );
};

const TASK_FIELDS = [TODO_FIELD, PRIORITY_FIELD, SCHEDULED_FIELD, DEADLINE_FIELD, CLOSED_FIELD, LAST_REPEAT_FIELD];

export const hasTaskFields = (fields: Fields): boolean => TASK_FIELDS.some((f) => Boolean(fields[f]));

/** Removes every Org task field (state, priority, dates, closing stamps) and the outline's done mark. */
export const clearTaskPatch = (fields: Fields): FieldPatch =>
  Object.fromEntries(
    [...TASK_FIELDS, ...(OUTLINE_DONE_FIELD in fields ? [OUTLINE_DONE_FIELD] : [])].map((f) => [f, undefined]),
  );

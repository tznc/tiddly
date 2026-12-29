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
  type Timestamp,
  type TodoSequence,
} from "./org-core";
import { readDates } from "./natural-date";
import { countWords, repeatWords } from "./repeat-words";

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

/** Shown for text the date commands cannot read. */
export const DATE_HINT = "That is not a day yet. Try “next Friday”, “in two weeks” or “every Monday at 9”.";

const DAY_FIRST =
  new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" }).formatToParts()[0].type === "day";

const inWords = (value: string): string => {
  const { date, time, warning } = parseTimestamp(value) as Timestamp;
  const day = new Date(`${date}T00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const early = warning ? ` · ${countWords(warning)} early` : "";
  return `${day}${time ? ` ${time}` : ""}${repeatWords(value)}${early}`;
};

/** Choices for "Schedule…" / "Set deadline…"; value "" removes the field. */
export const dateOptions = (query: string, now: string, current: string): Option[] => {
  const today = now.slice(0, 10);
  if (query.trim()) {
    const typed = resolveDateInput(query, today);
    return (typed ? [typed] : readDates(query, now, DAY_FIRST)).map((date) => {
      const value = moveTo(date, current);
      return { label: `Set to ${inWords(value)}`, value };
    });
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

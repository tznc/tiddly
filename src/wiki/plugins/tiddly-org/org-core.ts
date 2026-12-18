/**
 * Pure Org-style task model for tiddly-org: TODO keyword sequences, priorities,
 * planning timestamps (with Org repeaters/warnings) and state transitions, on
 * plain tiddler fields. "Now" is passed in as a floating `YYYY-MM-DDTHH:MM`.
 */

export const TODO_FIELD = "todo" as const;
export const PRIORITY_FIELD = "priority" as const;
export const SCHEDULED_FIELD = "scheduled" as const;
export const DEADLINE_FIELD = "deadline" as const;
export const CLOSED_FIELD = "closed" as const;
export const LAST_REPEAT_FIELD = "last-repeat" as const;
/** Done flag written by tiddly-bullets before the shared model existed. */
const LEGACY_DONE_FIELD = "outline-done";

export type TodoSequence = { active: string[]; done: string[] };

export const DEFAULT_TODO_SEQUENCE: TodoSequence = {
  active: ["TODO", "NEXT", "WAIT"],
  done: ["DONE", "CANCELLED"],
};

export type Fields = Record<string, unknown>;
/** Field changes to apply; `undefined` means "remove the field". */
export type FieldPatch = Record<string, string | undefined>;

export type RepeatUnit = "h" | "d" | "w" | "m" | "y";
export type Repeater = {
  kind: "+" | "++" | ".+";
  value: number;
  unit: RepeatUnit;
};
export type Warning = { value: number; unit: RepeatUnit; first?: true };
export type Timestamp = {
  date: string;
  time?: string;
  repeater?: Repeater;
  warning?: Warning;
};

const str = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

/** Parses an Org `#+TODO:` value, e.g. `TODO(t) WAIT(w@/!) | DONE(d!)`. */
export const parseTodoSequence = (spec: string): TodoSequence => {
  const clean = (part: string) =>
    part
      .split(/\s+/)
      .map((word) => word.replace(/\(.*\)$/, ""))
      .filter(Boolean);
  const [left, right] = spec.split("|");
  const active = clean(left ?? "");
  if (right !== undefined) return { active, done: clean(right) };
  if (active.length === 0) return DEFAULT_TODO_SEQUENCE;
  // Org rule: without `|`, the last keyword is the only done state.
  return { active: active.slice(0, -1), done: active.slice(-1) };
};

export const isDoneKeyword = (keyword: string, seq: TodoSequence): boolean =>
  seq.done.includes(keyword);

/** The item's keyword, reading the legacy bullets done flag when `todo` is unset. */
export const effectiveTodo = (fields: Fields): string => {
  const todo = str(fields[TODO_FIELD]);
  if (todo) return todo;
  return str(fields[LEGACY_DONE_FIELD]) === "yes" ? "DONE" : "";
};

/** Org `C-c C-t` order: none → each active → each done → none. */
export const cycleTodo = (current: string, seq: TodoSequence): string => {
  const order = ["", ...seq.active, ...seq.done];
  const index = order.indexOf(current);
  if (index === -1) return seq.active[0] ?? "";
  return order[(index + 1) % order.length];
};

export const cyclePriority = (current: string, range = "ABC"): string => {
  const order = [...range.split(""), ""];
  const index = order.indexOf(current);
  return order[(index + 1) % order.length];
};

const pad = (n: number) => String(n).padStart(2, "0");

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;
const REPEATER_RE = /^(\.\+|\+\+|\+)(\d+)([hdwmy])$/;
const WARNING_RE = /^(--?)(\d+)([hdwmy])$/;
const WEEKDAY_RE = /^\p{L}{2,}\.?$/u;

const validDate = (date: string): boolean => {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return (
    d.getUTCFullYear() === +m[1] &&
    d.getUTCMonth() === +m[2] - 1 &&
    d.getUTCDate() === +m[3]
  );
};

/**
 * Parses the field form (`2026-12-20T09:00 +1w -2d`) and Org timestamps
 * (`<2026-12-20 Sun 09:00 +1w>`). Returns null for anything else.
 */
export const parseTimestamp = (input: string): Timestamp | null => {
  const body = input
    .trim()
    .replace(/^[<[]/, "")
    .replace(/[>\]]$/, "");
  const tokens = body
    .replace(/^(\d{4}-\d{2}-\d{2})T/, "$1 ")
    .split(/\s+/)
    .filter(Boolean);
  const date = tokens.shift();
  if (!date || !validDate(date)) return null;
  const ts: Timestamp = { date };
  for (const token of tokens) {
    let m: RegExpExecArray | null;
    if ((m = TIME_RE.exec(token)) && !ts.time) {
      if (+m[1] > 23 || +m[2] > 59) return null;
      ts.time = `${pad(+m[1])}:${m[2]}`;
    } else if ((m = REPEATER_RE.exec(token)) && !ts.repeater) {
      ts.repeater = {
        kind: m[1] as Repeater["kind"],
        value: +m[2],
        unit: m[3] as RepeatUnit,
      };
    } else if ((m = WARNING_RE.exec(token)) && !ts.warning) {
      ts.warning = {
        value: +m[2],
        unit: m[3] as RepeatUnit,
        ...(m[1] === "--" ? { first: true as const } : {}),
      };
    } else if (!(WEEKDAY_RE.test(token) && !ts.time)) {
      return null;
    }
  }
  return ts;
};

/** Field form: `YYYY-MM-DD[THH:MM][ repeater][ warning]`. */
export const formatTimestamp = (ts: Timestamp): string => {
  const parts = [ts.time ? `${ts.date}T${ts.time}` : ts.date];
  if (ts.repeater)
    parts.push(`${ts.repeater.kind}${ts.repeater.value}${ts.repeater.unit}`);
  if (ts.warning)
    parts.push(
      `${ts.warning.first ? "--" : "-"}${ts.warning.value}${ts.warning.unit}`,
    );
  return parts.join(" ");
};

/** A UTC Date used as a calendar for floating local times (no DST effects). */
const toCalendar = (date: string, time = "00:00"): Date => {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi));
};

const shift = (at: Date, value: number, unit: RepeatUnit): Date => {
  const next = new Date(at.getTime());
  // setUTCMonth/FullYear roll day overflow forward (Jan 31 +1m = Mar 3), as Emacs does.
  if (unit === "h") next.setUTCHours(next.getUTCHours() + value);
  else if (unit === "d") next.setUTCDate(next.getUTCDate() + value);
  else if (unit === "w") next.setUTCDate(next.getUTCDate() + 7 * value);
  else if (unit === "m") next.setUTCMonth(next.getUTCMonth() + value);
  else next.setUTCFullYear(next.getUTCFullYear() + value);
  return next;
};

/** `YYYY-MM-DD` moved by `value` units, with the same overflow rules as repeaters. */
export const shiftDate = (
  date: string,
  value: number,
  unit: RepeatUnit,
): string => {
  const at = shift(toCalendar(date), value, unit);
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
};

const fromCalendar = (
  at: Date,
  base: Timestamp,
  withTime: boolean,
): Timestamp => {
  const date = `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
  const ts: Timestamp = { date };
  if (withTime) ts.time = `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
  if (base.repeater) ts.repeater = base.repeater;
  if (base.warning) ts.warning = base.warning;
  return ts;
};

/**
 * Next occurrence after the item is marked done at `nowFloating`
 * (`YYYY-MM-DDTHH:MM`). Org semantics: `+` shifts once, `++` shifts until
 * the date is in the future, `.+` shifts from now. Null without a repeater.
 */
export const advanceTimestamp = (
  ts: Timestamp,
  nowFloating: string,
): Timestamp | null => {
  const rep = ts.repeater;
  if (!rep) return null;
  const withTime = Boolean(ts.time) || rep.unit === "h";
  const [nowDate, nowTime = "00:00"] = nowFloating.split("T");
  const now = toCalendar(nowDate, nowTime);
  // Without a time of day, "in the future" means after today.
  const isFuture = (at: Date) =>
    withTime ? at > now : at > toCalendar(nowDate);

  if (rep.kind === "+")
    return fromCalendar(
      shift(toCalendar(ts.date, ts.time), rep.value, rep.unit),
      ts,
      withTime,
    );
  if (rep.kind === ".+") {
    const base = rep.unit === "h" ? now : toCalendar(nowDate, ts.time);
    return fromCalendar(shift(base, rep.value, rep.unit), ts, withTime);
  }
  let at = shift(toCalendar(ts.date, ts.time), rep.value, rep.unit);
  while (!isFuture(at)) at = shift(at, rep.value, rep.unit);
  return fromCalendar(at, ts, withTime);
};

/**
 * Field patch for moving an item to keyword `next` ("" = no keyword).
 * Entering a done state stamps `closed`, unless a planning date has a
 * repeater: then the dates advance, the keyword resets to the first active
 * state and `last-repeat` is stamped, as Org does.
 */
export const applyTodoState = (
  fields: Fields,
  next: string,
  seq: TodoSequence,
  nowFloating: string,
): FieldPatch => {
  const prev = effectiveTodo(fields);
  const hasClosed = str(fields[CLOSED_FIELD]) !== "";
  const patch: FieldPatch = { [TODO_FIELD]: next || undefined };

  if (isDoneKeyword(next, seq) && !isDoneKeyword(prev, seq)) {
    let repeated = false;
    for (const field of [SCHEDULED_FIELD, DEADLINE_FIELD]) {
      const ts = parseTimestamp(str(fields[field]));
      const advanced = ts && advanceTimestamp(ts, nowFloating);
      if (advanced) {
        patch[field] = formatTimestamp(advanced);
        repeated = true;
      }
    }
    if (repeated) {
      patch[TODO_FIELD] = seq.active[0] ?? prev;
      patch[LAST_REPEAT_FIELD] = nowFloating;
    } else {
      patch[CLOSED_FIELD] = nowFloating;
    }
  } else if (!isDoneKeyword(next, seq) && hasClosed) {
    patch[CLOSED_FIELD] = undefined;
  }
  return patch;
};

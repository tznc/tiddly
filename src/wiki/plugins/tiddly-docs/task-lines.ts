/**
 * Task state, priority and dates as plain text for an export. Notes keep them in fields, and Org
 * text keeps them in planning lines and `:LOGBOOK:` drawers, which the Org reader leaves out.
 * This changes only what is exported, never a note.
 */
import { effectiveTodo, parseTimestamp, PRIORITY_FIELD, type Fields, type RepeatUnit } from "../tiddly-org/org-core";

const UNITS: Record<RepeatUnit, string> = {
  h: "hour",
  d: "day",
  w: "week",
  m: "month",
  y: "year",
};
const count = (value: number, unit: RepeatUnit) => `${value} ${UNITS[unit]}${value === 1 ? "" : "s"}`;

/** `<2026-12-20 Sun 09:00 +1w>` or the field form, in words. Other text stays, without its brackets. */
const plainDate = (stamp: string): string => {
  const at = parseTimestamp(stamp);
  if (!at) return stamp.replace(/^[<[]|[>\]]$/g, "");
  const { date, time, repeater, warning } = at;
  let out = time ? `${date} ${time}` : date;
  if (repeater) {
    out += `, repeats every ${repeater.value === 1 ? UNITS[repeater.unit] : count(repeater.value, repeater.unit)}`;
  }
  if (warning) out += `, warns ${count(warning.value, warning.unit)} before`;
  return out;
};

const DATE_FIELDS = [
  ["scheduled", "Scheduled"],
  ["deadline", "Deadline"],
  ["closed", "Closed"],
];

const escapeMarkdown = (text: string) => text.replace(/[\\`*_[\]<>#~^$|@]/g, "\\$&");

/** One Markdown line for a note's task fields; "" for a note without them. */
export const taskLine = (fields: Fields): string => {
  const todo = effectiveTodo(fields);
  const priority = String(fields[PRIORITY_FIELD] ?? "").trim();
  const parts = [todo && escapeMarkdown(todo), priority && `Priority ${escapeMarkdown(priority)}`];
  for (const [field, label] of DATE_FIELDS) {
    const value = String(fields[field] ?? "").trim();
    if (value) parts.push(`${label} ${escapeMarkdown(plainDate(value))}`);
  }
  return parts.filter(Boolean).join(" · ");
};

const STAMP = String.raw`[<[]\d{4}-\d{2}-\d{2}[^<>[\]\n]*[>\]]`;
const PLANNING = new RegExp(String.raw`^\s*(?:(?:SCHEDULED|DEADLINE|CLOSED):\s*${STAMP}(?:--${STAMP})?\s*)+$`);
const PLANNING_PART = new RegExp(String.raw`(SCHEDULED|DEADLINE|CLOSED):\s*(${STAMP}(?:--${STAMP})?)`, "g");

const plainStamps = (line: string) =>
  line.replace(new RegExp(`(${STAMP})(--)?`, "g"), (_, stamp, range) => plainDate(stamp) + (range ? " to " : ""));

const logLine = (line: string) =>
  plainStamps(line.replace(/^(\s*)CLOCK:/, "$1- Clock").replace(/\s*=>\s*(\d+:\d+)\s*$/, ", $1"));

export const orgTasksAsText = (source: string): string => {
  const out: string[] = [];
  let block = "";
  let planning: string[] = [];
  // Where Org reads planning lines and the property drawer: directly below a heading.
  let belowHeading = false;
  let drawer: "" | "properties" | "logbook" = "";
  const writePlanning = () => {
    if (planning.length) out.push("", planning.join(" · "), "");
    planning = [];
  };
  const lines = source.split("\n");
  // The last line that closes each kind of block: one opened after it is never closed, so it is no block.
  const closedAt = new Map(lines.map((line, at) => [line.trim().toUpperCase(), at]));
  for (const [at, line] of lines.entries()) {
    const mark = line.trim().toUpperCase();
    // A drawer cannot hold a heading, so one that was never closed ends here.
    if (/^\*+ /.test(line)) drawer = "";
    if (drawer === "logbook") {
      if (mark === ":END:") {
        drawer = "";
        out.push("", ""); // Two blank lines end an Org list, so one that follows stays apart.
      } else out.push(logLine(line));
      continue;
    }
    if (drawer === "properties") {
      out.push(line);
      if (mark === ":END:") drawer = "";
      continue;
    }
    if (belowHeading && PLANNING.test(line)) {
      for (const [, word, stamp] of line.matchAll(PLANNING_PART)) {
        planning.push(`${word[0]}${word.slice(1).toLowerCase()} ${plainStamps(stamp)}`);
      }
      continue;
    }
    if (belowHeading && mark === ":PROPERTIES:") {
      drawer = "properties";
      out.push(line);
      continue;
    }
    belowHeading = false;
    writePlanning();
    if (block) {
      if (mark === `#+END_${block}`) block = "";
    } else if (mark === ":LOGBOOK:") {
      drawer = "logbook";
      out.push("");
      continue;
    } else {
      block = /^#\+BEGIN_(\S+)/.exec(mark)?.[1] ?? "";
      if ((closedAt.get(`#+END_${block}`) ?? -1) < at) block = "";
      belowHeading = /^\*+ /.test(line);
    }
    out.push(line);
  }
  writePlanning();
  return out.join("\n");
};

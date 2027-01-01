/** Which note is the journal entry of which day. A day is a local `YYYY-MM-DD` key. */
import { formatDayKeyLocal } from "../tiddly-calendar/calendar-core";
import { isProtectedTitle } from "../shared-utils";
import { isJournalByConfiguredTags } from "../tiddly-trash/trash-core";
import { prepareUnwrittenNote, type UnwrittenNoteTw } from "../unwritten-note";

export type JournalTw = UnwrittenNoteTw & {
  wiki: { filterTiddlers(filter: string): string[]; tiddlerExists(title: string): boolean };
  utils: {
    formatDateString(date: Date, template: string): string;
    stringifyDate(date: Date): string;
    parseStringArray(value: unknown): string[] | null;
  };
};

export const JOURNAL_VIEW_TITLE = "$:/plugins/tiddly-app-journal/ui/JournalView";

const TITLE_CONFIG = "$:/config/NewJournal/Title";

/** Titles always read as days: Obsidian's daily notes and Logseq's journal pages. */
const KNOWN_TITLES = ["YYYY-0MM-0DD", "mmm DDth, YYYY"];

/** The codes of `formatDateString`, in the order that it tries them. */
const DATE_CODES =
  /TIMESTAMP|0hh12|wYYYY|hh12|DDth|YYYY|aYYYY|\{era:[^,|}]*\|[^}|]*\|[^}]*\}|0hh|0mm|0ss|0XXX|0DD|0MM|0WW|0ddddd|ddddd|dddd|ddd|mmm|DDD|MMM|TZD|wYY|[ap]m|hh|mm|ss|XXX|[AP]M|DD|MM|WW|YY/g;

/** Noon, so that a daylight saving change at midnight cannot move the day. */
export function dateOfDay(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date, 12);
}

/** Days are local, so a title format that asks for UTC is read as local too. */
const localTemplate = (template: string): string => template.replace(/^\[UTC\]/, "");

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type TitleReader = (title: string) => string | null;

/** Reads the day back out of a title, or null if the template does not name a full date. */
export function titleReader(utils: JournalTw["utils"], template: string): TitleReader | null {
  const monthNames = (code: string) =>
    Array.from({ length: 12 }, (_, month) => utils.formatDateString(new Date(2026, month, 1, 12), code));
  const parts: ((match: string) => [part: "year" | "month" | "day", value: number])[] = [];
  const capture = (part: "year" | "month" | "day", pattern: string, read = Number as (match: string) => number) => {
    parts.push((match) => [part, read(match)]);
    return `(${pattern})`;
  };
  const patternOf = (code: string): string => {
    if (code === "YYYY") return capture("year", "\\d{4}");
    if (code === "YY") return capture("year", "\\d\\d", (match) => 2000 + Number(match));
    if (code === "0MM" || code === "MM") return capture("month", code === "MM" ? "\\d{1,2}" : "\\d\\d");
    if (code === "MMM" || code === "mmm") {
      const names = monthNames(code);
      return capture("month", names.map(escapeRegExp).join("|"), (match) => names.indexOf(match) + 1);
    }
    if (code === "DDth") return `${capture("day", "\\d{1,2}")}[^\\d\\s]*`;
    if (code === "0DD" || code === "DD") return capture("day", code === "DD" ? "\\d{1,2}" : "\\d\\d");
    return ".+?";
  };
  const source = localTemplate(template);
  let pattern = "";
  let end = 0;
  for (const match of source.matchAll(DATE_CODES)) {
    pattern += escapeRegExp(source.slice(end, match.index).replace(/\\/g, "")) + patternOf(match[0]);
    end = match.index + match[0].length;
  }
  // One or two digits followed by one or two digits: "2026111" is 11 January and 1 November.
  if (pattern.includes("\\d{1,2})(\\d{1,2}")) return null;
  const regExp = new RegExp(`^${pattern}${escapeRegExp(source.slice(end).replace(/\\/g, ""))}$`);

  const read: TitleReader = (title) => {
    const match = regExp.exec(title);
    if (!match) return null;
    const { year, month, day } = Object.fromEntries(parts.map((part, index) => part(match[index + 1])));
    const date = new Date(year, month - 1, day, 12);
    return date.getMonth() === month - 1 && date.getDate() === day ? formatDayKeyLocal(date) : null;
  };
  const sample = utils.formatDateString(new Date(2026, 10, 23, 12), source);
  return read(sample) === "2026-11-23" ? read : null;
}

export type Journal = {
  /** Entries by day, newest day first. A day can have more than one: any note with a journal tag counts. */
  days: Map<string, string[]>;
  /** The note named after this day: the one that exists, or the title for a new one. */
  entryOf(day: string): string;
};

/** `now` is the time that today's title gets, if its format has one. */
export function readJournal(tw: JournalTw, now = new Date()): Journal {
  const { wiki, utils } = tw;
  const configured = wiki.getTiddlerText(TITLE_CONFIG, KNOWN_TITLES[0]);
  const readers = [...new Set([configured, ...KNOWN_TITLES])].map((template) => ({
    template,
    read: titleReader(utils, template),
  }));
  const tags = journalTags(tw);
  const found = new Map<string, string[]>();
  const entries = new Map<string, string>();
  const used = new Map([[configured, 0]]);

  for (const title of wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")) {
    if (isProtectedTitle(title)) continue;
    let day: string | null = null;
    for (const { template, read } of readers) {
      day = read?.(title) ?? null;
      if (!day) continue;
      used.set(template, (used.get(template) ?? 0) + 1);
      break;
    }
    if (day) {
      entries.set(day, title);
    } else {
      const fields = wiki.getTiddler(title)?.fields ?? {};
      const created = fields.created ?? fields.modified;
      if (!(created instanceof Date)) continue;
      const tagged = isJournalByConfiguredTags((fields.tags as string[] | undefined) ?? [], tags);
      // Only for a title format without a full date: a reader has already refused the title.
      const titled = () => !readers[0].read && utils.formatDateString(created, configured) === title;
      if (!tagged && !titled()) continue;
      day = formatDayKeyLocal(created);
    }
    const titles = found.get(day);
    if (!titles) found.set(day, [title]);
    else if (entries.get(day) === title) titles.unshift(title);
    else titles.push(title);
  }

  // Someone's own title format wins. Without one, use the format of most entries: a Logseq
  // or Obsidian folder keeps the titles that those apps look for.
  const [mostUsed] = [...used].reduce((most, next) => (next[1] > most[1] ? next : most));
  const template = wiki.tiddlerExists(TITLE_CONFIG) ? configured : mostUsed;
  return {
    days: new Map([...found].sort(([a], [b]) => b.localeCompare(a))),
    entryOf: (day) =>
      entries.get(day) ??
      utils.formatDateString(day === formatDayKeyLocal(now) ? now : dateOfDay(day), localTemplate(template)),
  };
}

function journalTags({ wiki, utils }: JournalTw): string[] {
  const config = "$:/config/NewJournal/Tags";
  const field = wiki.getTiddler(config)?.fields.tags as string[] | undefined;
  return [...new Set([...(utils.parseStringArray(wiki.getTiddlerText(config, "")) ?? []), ...(field ?? [])])];
}

export type DayState = "written" | "missed" | "today" | "future" | "before";

/** Days count as missed from the first entry on, so a new journal starts without any. */
export function stateOfDay({ days }: Journal, day: string, today: string): DayState {
  if (day > today) return "future";
  if (days.has(day)) return "written";
  if (day === today) return "today";
  const first = [...days.keys()].at(-1);
  return first && day > first ? "missed" : "before";
}

/** Written days in a row up to today, and written days this month. An unwritten today does not end the streak. */
export function journalProgress({ days }: Journal, today: string): { streak: number; month: number } {
  const date = dateOfDay(today);
  const previousDay = () => date.setDate(date.getDate() - 1);
  if (!days.has(today)) previousDay();
  let streak = 0;
  for (; days.has(formatDayKeyLocal(date)); previousDay()) streak++;
  const month = [...days.keys()].filter((day) => day <= today && day.slice(0, 7) === today.slice(0, 7)).length;
  return { streak, month };
}

/** Makes a day's entry ready to type in. It is saved once something is typed. */
export function prepareEntry(tw: JournalTw, journal: Journal, day: string): void {
  if (journal.days.has(day)) return;
  prepareUnwrittenNote(tw, {
    title: journal.entryOf(day),
    text: tw.wiki.getTiddlerText("$:/config/NewJournal/Text", ""),
    tags: journalTags(tw),
    type: "text/vnd.tiddlywiki",
    ...(day === formatDayKeyLocal(new Date()) ? {} : { created: tw.utils.stringifyDate(dateOfDay(day)) }),
  });
}

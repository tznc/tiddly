/** Reads a date written in ordinary words, for the Org date commands. */
import { en } from "chrono-node";

import { shiftDate } from "./org-core";
import { toFloating } from "./todo-actions";

type Unit = "d" | "w" | "m" | "y";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAY = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?";
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, other: 2, two: 2, second: 2, three: 3, four: 4 };
const PLACES: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4 };
const ADVERBS: Record<string, string> = { daily: "day", weekly: "week", monthly: "month", yearly: "year" };

const SPELLINGS: [RegExp, string][] = [
  [/[’']/g, ""],
  [/\b(?:end of (?:the )?day|eod)\b/g, "today"],
  [/\bquarterly\b/g, "every 3 months"],
  [/\b(every|each) (?:morning|afternoon|evening|night)\b/g, "$1 day"],
  [/\b(?:tomm?orr?ow|tmrw?|tmw|tom)\b/g, "tomorrow"],
  [/\b(?:a )?fortnight\b/g, "2 weeks"],
  [/\bfortnightly\b/g, "every 2 weeks"],
  [/\bannually\b/g, "yearly"],
  [/\bweek after next\b/g, "in 2 weeks"],
  [/\beo([wmy])\b/g, "end of eo$1"],
  [/\beow\b/g, "week"],
  [/\beom\b/g, "month"],
  [/\beoy\b/g, "year"],
  [/\bchristmas eve\b/g, "24 december"],
  [/\b(?:christmas|xmas)(?: day)?\b/g, "25 december"],
  [/\bnew years eve\b/g, "31 december"],
  [/\bnew years?(?: day)?\b/g, "1 january"],
  [new RegExp(`\\bnext week (?:on )?(${WEEKDAY})\\b`, "g"), "$1 next week"],
];

/** Words that carry no date of their own. */
const FILLER = /\b(?:on|at|by|due|the|from|starting|of|in|for|sometime|around|about|coming|later)\b|[\s,.!?]+/g;

const iso = (year: number, month: number, day: number) => toFloating(new Date(year, month, day)).slice(0, 10);
const local = (date: string) => new Date(date.includes("T") ? date : `${date}T00:00`);
const count = (word: string | undefined) => (word ? (COUNTS[word] ?? Number(word)) : 1);

/** The first day of a month in words: a name, "next month", or this month. */
const monthOf = (words: string, now: Date): Date => {
  const named = MONTHS.indexOf(words.slice(0, 3));
  if (named >= 0 && /^[a-z]+$/.test(words))
    return new Date(now.getFullYear() + (named < now.getMonth() ? 1 : 0), named, 1);
  return new Date(now.getFullYear(), now.getMonth() + (words.startsWith("next") ? 1 : 0), 1);
};

const nthWeekday = (place: string, weekday: string, month: Date): string => {
  const wanted = DAYS.indexOf(weekday.slice(0, 3));
  const [year, m] = [month.getFullYear(), month.getMonth()];
  if (place !== "last") return iso(year, m, 1 + ((wanted - month.getDay() + 7) % 7) + 7 * (PLACES[place] - 1));
  const end = new Date(year, m + 1, 0);
  return iso(year, m, end.getDate() - ((end.getDay() - wanted + 7) % 7));
};

/** The next day of that number, on that weekday if one is named. */
const nthDay = (day: number, weekday: string | undefined, now: Date): string | undefined => {
  for (let ahead = 0; ahead < 48; ahead++) {
    const date = new Date(now.getFullYear(), now.getMonth() + ahead, day);
    if (date.getDate() !== day || iso(date.getFullYear(), date.getMonth(), day) < toFloating(now).slice(0, 10))
      continue;
    if (!weekday || DAYS[date.getDay()] === weekday.slice(0, 3)) return iso(date.getFullYear(), date.getMonth(), day);
  }
};

const partOf = (part: string, next: boolean, span: string, now: Date): string => {
  const at = part === "end" ? 2 : part.startsWith("mid") ? 1 : 0;
  const find = (ahead: number): string => {
    if (span === "week") {
      const monday = now.getDate() - ((now.getDay() + 6) % 7) + 7 * ahead;
      return iso(now.getFullYear(), now.getMonth(), monday + [0, 2, 4][at]);
    }
    if (span === "year") return iso(now.getFullYear() + ahead + (at === 2 ? 1 : 0), at === 1 ? 6 : 0, at === 2 ? 0 : 1);
    const month = monthOf(span === "month" ? "" : span, now);
    const step = span === "month" ? ahead : ahead * 12;
    return iso(month.getFullYear(), month.getMonth() + step + (at === 2 ? 1 : 0), [1, 15, 0][at]);
  };
  const found = find(next ? 1 : 0);
  return found < toFloating(now).slice(0, 10) ? find(1) : found;
};

const read = (text: string, now: Date, dayFirst: boolean): string | null => {
  const from = new RegExp(
    `^(?:(an?|one|two|three|four|\\d+) )?(day|week|month|year)s? (after|from|on|before) (.+)$`,
  ).exec(text);
  if (from && from[4] !== "now") {
    const base = read(from[4], now, dayFirst);
    const days = count(from[1]) * (from[3] === "before" ? -1 : 1);
    return base && shiftDate(base.slice(0, 10), days, from[2][0] as Unit) + base.slice(10);
  }
  const past = /\b(?:last|ago|yesterday)\b/;
  const plain = text
    .replace(
      new RegExp(
        `\\b(first|second|third|fourth|last) (${WEEKDAY}) (?:of|in) (?:the )?((?:next |this )?month|${MONTH})\\b`,
      ),
      (_, place, weekday, month) => nthWeekday(place, weekday, monthOf(month, now)),
    )
    .replace(
      new RegExp(
        `\\b(end|start|beginning|middle|mid)(?:[ -]of)?[ -](?:the )?(next |this )?(week|month|year|${MONTH})\\b`,
      ),
      (_, part, next, span) => partOf(part, next === "next ", span, now),
    );
  const dated = new RegExp(`\\b${MONTH}\\b`).test(plain)
    ? plain
    : plain.replace(
        new RegExp(`(?:\\b(${WEEKDAY}) )?(?:\\bthe )?\\b(\\d{1,2})(?:st|nd|rd|th)\\b`),
        (whole, weekday, day) => nthDay(Number(day), weekday, now) ?? whole,
      );
  const found = (dayFirst ? en.GB : en.casual).parse(dated, now, { forwardDate: !past.test(dated) });
  if (found.length !== 1) return null;
  const [{ index, text: used, start }] = found;
  if ((dated.slice(0, index) + dated.slice(index + used.length)).replace(FILLER, "")) return null;
  const date = start.date();
  const timed = start.isCertain("hour");
  const day = start.isCertain("day") || start.isCertain("weekday") || start.isCertain("month");
  if (timed && !day && date < now) date.setDate(date.getDate() + 1);
  const value = toFloating(date);
  return timed ? value : value.slice(0, 10);
};

/**
 * Field forms (`2027-01-08T15:00 +1w`) of the date in `input`, the likeliest
 * first. None when a word is left over, because the date could then be wrong.
 */
export const readDates = (input: string, now: string, dayFirst: boolean): string[] => {
  const today = local(now);
  let text = input.trim().toLowerCase().replace(/\s+/g, " ");
  for (const [spelling, plain] of SPELLINGS) text = text.replace(spelling, plain);
  text = text.replace(/\b(daily|weekly|monthly|yearly)\b/, (word) => `every ${ADVERBS[word]}`);

  let repeat = "";
  text = text
    .replace(
      new RegExp(
        `\\b(?:every|each) (?:(other|second|two|three|four|\\d+) )?(?:(day|week|month|year)s?\\b|(?=(?:${WEEKDAY}|(${MONTH}))\\b))`,
      ),
      (_, n, unit, month) => {
        repeat = ` +${count(n)}${unit ? unit[0] : month ? "y" : "w"}`;
        return "";
      },
    )
    .trim();
  if (repeat) text = text.replace(new RegExp(`\\b(${WEEKDAY})\\b`), (day) => day.slice(0, 3));

  const date = repeat && !text ? now.slice(0, 10) : read(text, today, dayFirst);
  if (!date) return [];
  const sooner = shiftDate(date.slice(0, 10), -7, "d");
  const either = !repeat && new RegExp(`\\bnext ${WEEKDAY}\\b`).test(text) && sooner > now.slice(0, 10);
  return [date + repeat, ...(either ? [sooner + date.slice(10)] : [])];
};

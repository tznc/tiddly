import { expect, it } from "vitest";

import { readDates } from "./natural-date";

const now = "2026-12-29T10:00";
const first = (text: string, dayFirst = false) => readDates(text, now, dayFirst)[0];

it.each([
  ["friday", "2027-01-01"],
  ["friday?", "2027-01-01"],
  ["the coming friday", "2027-01-01"],
  ["next week friday", "2027-01-08"],
  ["a week on friday", "2027-01-08"],
  ["later today", "2026-12-29"],
  ["end of day", "2026-12-29"],
  ["Fri", "2027-01-01"],
  ["next Friday", "2027-01-08"],
  ["on friday at 3pm", "2027-01-01T15:00"],
  ["9am friday", "2027-01-01T09:00"],
  ["tomorow 3pm", "2026-12-30T15:00"],
  ["tomorrow morning", "2026-12-30"],
  ["tonight", "2026-12-29"],
  ["3pm", "2026-12-29T15:00"],
  ["8am", "2026-12-30T08:00"],
  ["in 3 hours", "2026-12-29T13:00"],
  ["in two weeks", "2027-01-12"],
  ["in a fortnight", "2027-01-12"],
  ["day after tomorrow", "2026-12-31"],
  ["a week from monday", "2027-01-11"],
  ["two days before christmas", "2027-12-23"],
  ["week after next", "2027-01-12"],
  ["sometime next week", "2027-01-05"],
  ["this weekend", "2027-01-02"],
  ["end of the week", "2027-01-01"],
  ["eow", "2027-01-01"],
  ["end of next week", "2027-01-08"],
  ["eom", "2026-12-31"],
  ["end of february", "2027-02-28"],
  ["beginning of february", "2027-02-01"],
  ["mid january", "2027-01-15"],
  ["the 5th", "2027-01-05"],
  ["friday the 8th", "2027-01-08"],
  ["first monday of february", "2027-02-01"],
  ["last friday of next month", "2027-01-29"],
  ["last friday", "2026-12-25"],
  ["3 days ago", "2026-12-26"],
  ["jan 5", "2027-01-05"],
  ["5 January 2028", "2028-01-05"],
  ["new year's eve", "2026-12-31"],
])("%s → %s", (text, expected) => {
  expect(first(text)).toBe(expected);
});

it.each([
  ["every friday", "2027-01-01 +1w"],
  ["every morning at 8", "2026-12-30T08:00 +1d"],
  ["every jan 5", "2027-01-05 +1y"],
  ["quarterly", "2026-12-29 +3m"],
  ["every monday at 9", "2027-01-04T09:00 +1w"],
  ["every other friday", "2027-01-01 +2w"],
  ["every 3 days starting tomorrow", "2026-12-30 +3d"],
  ["weekly on mondays", "2027-01-04 +1w"],
  ["monthly on the 5th", "2027-01-05 +1m"],
  ["daily at 8am", "2026-12-30T08:00 +1d"],
])("%s → %s", (text, expected) => {
  expect(first(text)).toBe(expected);
});

it("reads 1/5 the way the reader's locale writes it", () => {
  expect(first("1/5", false)).toBe("2027-01-05");
  expect(first("1/5", true)).toBe("2027-05-01");
});

it("offers both Fridays that next Friday can mean", () => {
  expect(readDates("next friday", now, false)).toEqual(["2027-01-08", "2027-01-01"]);
  expect(readDates("next friday at 9am", now, false)).toEqual(["2027-01-08T09:00", "2027-01-01T09:00"]);
});

it.each(["", "buy milk", "friday buy milk", "feb 30", "every weekday", "next", "purple monday dishwasher"])(
  "offers no date for %j, rather than one that ignores some of the words",
  (text) => {
    expect(readDates(text, now, false)).toEqual([]);
  },
);

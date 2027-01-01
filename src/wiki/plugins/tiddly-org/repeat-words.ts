import { parseTimestamp } from "./org-core";

const UNITS = { h: "hour", d: "day", w: "week", m: "month", y: "year" } as const;

/** An interval in plain words, such as "2 days". */
export const countWords = ({ value, unit }: { value: number; unit: keyof typeof UNITS }): string =>
  `${value} ${UNITS[unit]}${value === 1 ? "" : "s"}`;

/** The repeat of a date field in plain words, as a suffix for its chip; "" without one. */
export const repeatWords = (value: string): string => {
  const repeat = parseTimestamp(value)?.repeater;
  if (!repeat) return "";
  const { kind, value: n, unit } = repeat;
  const every = n === 1 ? `every ${UNITS[unit]}` : `every ${countWords(repeat)}`;
  return ` · ${every}${kind === ".+" ? " after done" : ""}`;
};

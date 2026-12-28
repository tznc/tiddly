// What a text is cut into before it is compared. Apart from diff.ts, whose verifier cannot read it.

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
export const words = (text: string): string[] => Array.from(WORDS.segment(text), (part) => part.segment);

/** A pair with less in common than this reads better as the old text and the new text. */
export const MIN_SHARED = 0.4;

// A backtick fence has no backtick after it: a line such as ```x``` is inline code.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
const LIST_ITEM = /^\s*([-*+]|\d{1,9}[.)])(\s|$)/;
const isTableRule = (line: string): boolean => line.includes("|") && /^[\s|:-]*-[\s|:-]*$/.test(line);

/** Markdown whose lines mean nothing apart from each other: code, lists and tables. */
export const isWholeBlock = (unit: string): boolean =>
  /^( {4}|\t)/.test(unit) ||
  unit.split("\n").some((line) => FENCE.test(line) || LIST_ITEM.test(line) || isTableRule(line));

/** Splits Markdown on blank lines outside code fences, so a fence, a table or a list stays one
 * unit. A fence is a unit of its own unless it is part of a list item. */
export const markdownUnits = (text: string): string[] => {
  const units: string[] = [];
  let lines: string[] = [];
  let blanks: string[] = [];
  let fence = "";
  let inList = false;
  let nested = false;
  const close = (): void => {
    if (lines.length > 0) units.push(lines.join("\n"));
    lines = [];
    inList = false;
  };
  for (const line of text.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      lines.push(line);
      if (mark?.startsWith(fence) && line.trim() === mark) {
        fence = "";
        if (!nested) close();
      }
      continue;
    }
    if (!line.trim()) {
      blanks.push(line);
      continue;
    }
    // A list goes on past a blank line with its next item or an indented line.
    if (inList && (LIST_ITEM.test(line) || /^\s{2}/.test(line))) lines.push(...blanks);
    else if (blanks.length > 0) close();
    blanks = [];
    if (mark) {
      fence = mark;
      nested = inList && /^\s/.test(line);
      if (!nested) close();
    } else if (LIST_ITEM.test(line)) {
      inList = true;
    }
    lines.push(line);
  }
  close();
  return units;
};

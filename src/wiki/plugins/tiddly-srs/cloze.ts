/**
 * Cloze deletions in Anki syntax: `{{c1::hidden text}}` or `{{c1::hidden text::hint}}`.
 * Pure string helpers shared by the card parser and the wikitext rule that renders clozes in notes.
 * Card sides are returned as wikitext, using `@@.class text@@` styled spans.
 */

/** Matches one deletion: group 1 is the number, 2 the text, 3 the optional hint. */
export const CLOZE_PATTERN = /\{\{c(\d+)::((?:(?!::|\}\}).)*?)(?:::((?:(?!\}\}).)*?))?\}\}/g;

const each = (line: string) => [...line.matchAll(new RegExp(CLOZE_PATTERN.source, "g"))];

export function hasCloze(line: string): boolean {
  return each(line).length > 0;
}

export function clozeNumbers(line: string): number[] {
  return [...new Set(each(line).map((match) => Number(match[1])))];
}

const replace = (line: string, fn: (n: number, text: string, hint: string | undefined) => string) =>
  line.replace(new RegExp(CLOZE_PATTERN.source, "g"), (_all, n: string, text: string, hint?: string) =>
    fn(Number(n), text, hint),
  );

export function stripCloze(line: string): string {
  return replace(line, (_n, text) => text);
}

export function maskCloze(line: string, asked: number): string {
  return replace(line, (n, text, hint) => (n === asked ? `@@.tiddly-cloze-blank [${hint?.trim() || "..."}]@@` : text));
}

export function revealCloze(line: string, asked: number): string {
  return replace(line, (n, text) => (n === asked ? `@@.tiddly-cloze-answer ${text}@@` : text));
}

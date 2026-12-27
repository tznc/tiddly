/**
 * Cloze deletions in Anki syntax: `{{c1::hidden text}}` or `{{c1::hidden text::hint}}`.
 * Pure string helpers shared by the card parser and the wikitext rule that renders clozes in notes.
 * Card sides keep the note's markup, plus HTML spans that both wikitext and Markdown draw.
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

const replace = (line: string, fn: (n: number, text: string, hint: string | undefined, offset: number) => string) =>
  line.replace(
    new RegExp(CLOZE_PATTERN.source, "g"),
    (_all, n: string, text: string, hint: string | undefined, offset: number) => fn(Number(n), text, hint, offset),
  );

export function stripCloze(line: string): string {
  return replace(line, (_n, text) => text);
}

// A span shows as text inside `code`, and in note types without HTML (`styled` false).
const span = (line: string, offset: number, styled: boolean, name: string, text: string) =>
  styled && line.slice(0, offset).split("`").length % 2 ? `<span class="tiddly-cloze-${name}">${text}</span>` : text;

export function maskCloze(line: string, asked: number, styled = true): string {
  return replace(line, (n, text, hint, offset) =>
    n === asked ? span(line, offset, styled, "blank", `[${hint?.trim() || "..."}]`) : text,
  );
}

export function revealCloze(line: string, asked: number, styled = true): string {
  return replace(line, (n, text, _hint, offset) => (n === asked ? span(line, offset, styled, "answer", text) : text));
}

/**
 * Finds flashcards in a tiddler:
 * - inline: a `question :: answer` line;
 * - definition: a `; question` line followed by `: answer` lines (a TiddlyWiki definition list);
 * - cloze: a line with `{{c1::hidden}}` deletions, one card per cloze number;
 * - note: the whole tiddler (title asks, text answers) when its `flashcard` field is `yes`.
 * Only prose notes hold cards, see `PROSE_TYPES`.
 *
 * A card's id is durable: once a card is first reviewed it gets a random id, kept in a hidden
 * `<!--srs:id-->` marker at the end of its line (or the `srs-id` field for a whole-tiddler card).
 * In a table row that is inside the last cell, and before a Markdown hard line break.
 * The marker is read anywhere on the line, because text can be typed after it. Edits to the
 * question or answer keep the id, so they keep the schedule. Before that, a card has a
 * provisional id (`p…`), derived from its text, that nothing is stored under.
 */

import { clozeNumbers, maskCloze, revealCloze, stripCloze } from "./cloze";

export const FLASHCARD_FIELD = "flashcard" as const;
export const ID_FIELD = "srs-id" as const;

export interface ParsedCard {
  id: string;
  /** True once the id is stored in the tiddler; false for a provisional id. */
  durable: boolean;
  source: string;
  kind: "inline" | "definition" | "cloze" | "note";
  /** The cloze number this card asks, for cloze cards. */
  clozeNumber?: number;
  question: string;
  answer: string;
  /** Line that holds (or will hold) the id marker; -1 for a whole-tiddler card. */
  line: number;
}

// Not before a backtick: that is a marker quoted as code.
const MARKER = /\s*<!--srs:([0-9a-z]+)-->(?!`)/g;
// What must stay at the end of a line: a table row's closing pipe (with merged cells and the row
// type), or else a hard line break (an odd backslash with the space before it, or spaces).
const TABLE_ROW = /^[\s>]*\|/;
const ROW_END = /\s*(?:\|\s*[<>~]\s*)*\|[cfhk]?\s*$/;
const LINE_END = /(?:\s*(?<!\\)(?:\\\\)*\\|\s*)$/;
const INLINE = /^(.*\S)\s+::\s+(\S.*)$/;
const FENCE = /^\s*(```|~~~)/;
/** Note types that hold prose. An id marker would break data such as JSON or a drawing. */
const PROSE_TYPES = new Set([
  "",
  "text/vnd.tiddlywiki",
  "text/x-markdown",
  "text/markdown",
  "text/plain",
  "text/x-org",
]);

/** FNV-1a (32-bit), in base 36. */
function hash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function provisionalId(source: string, question: string): string {
  return `p${hash(`${source}\u0000${question.trim()}`)}`;
}

/** A new random card id: 10 base-36 characters. */
export function newCardId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join("");
}

function splitMarker(line: string): { content: string; id?: string } {
  const [first] = line.matchAll(MARKER);
  return { content: line.replace(MARKER, ""), id: first?.[1] };
}

function card(
  source: string,
  kind: ParsedCard["kind"],
  question: string,
  answer: string,
  line: number,
  id?: string,
): ParsedCard {
  return { id: id ?? provisionalId(source, question), durable: Boolean(id), source, kind, question, answer, line };
}

export function parseCards(title: string, fields: Record<string, unknown>): ParsedCard[] {
  if (!PROSE_TYPES.has(String(fields.type ?? ""))) return [];
  const text = typeof fields.text === "string" ? fields.text : "";
  if (
    String(fields[FLASHCARD_FIELD] ?? "")
      .trim()
      .toLowerCase() === "yes"
  ) {
    const id = typeof fields[ID_FIELD] === "string" && fields[ID_FIELD] ? (fields[ID_FIELD] as string) : undefined;
    return text.trim() ? [card(title, "note", title, text.trim(), -1, id)] : [];
  }

  const cards: ParsedCard[] = [];
  const lines = text.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    if (FENCE.test(raw)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !raw.trim()) continue;
    const { content, id } = splitMarker(raw);

    if (content.startsWith(";")) {
      const answer: string[] = [];
      let answerId: string | undefined;
      while (lines[i + 1]?.startsWith(":")) {
        i += 1;
        // An Anki import puts the marker after the last answer line.
        const part = splitMarker(lines[i]!.slice(1));
        answer.push(part.content.trim());
        answerId ??= part.id;
      }
      const question = content.slice(1).trim();
      if (question && answer.length)
        cards.push(card(title, "definition", question, answer.join("\n\n"), i - answer.length, id ?? answerId));
      continue;
    }

    const numbers = clozeNumbers(content);
    if (numbers.length) {
      for (const n of numbers) {
        cards.push({
          ...card(title, "cloze", maskCloze(content.trim(), n), revealCloze(content.trim(), n), i, id && `${id}-c${n}`),
          ...(id ? {} : { id: provisionalId(title, `${stripCloze(content)}\u0000c${n}`) }),
          clozeNumber: n,
        });
      }
      continue;
    }

    const inline = INLINE.exec(content);
    if (inline) cards.push(card(title, "inline", inline[1]!.trim(), inline[2]!.trim(), i, id));
  }
  return cards;
}

/** The tiddler's fields with `id` stored for `target`: a marker on its line, or the id field. */
export function withCardId(fields: Record<string, unknown>, target: ParsedCard, id: string): Record<string, unknown> {
  if (target.kind === "note") return { ...fields, [ID_FIELD]: id };
  const lines = String(fields.text ?? "").split(/\r?\n/);
  const { content } = splitMarker(lines[target.line] ?? "");
  const rowEnd = TABLE_ROW.test(content) ? content.search(ROW_END) : -1;
  const end = rowEnd < 0 ? content.search(LINE_END) : rowEnd;
  lines[target.line] = `${content.slice(0, end).trimEnd()} <!--srs:${id}-->${content.slice(end)}`;
  return { ...fields, text: lines.join("\n") };
}

/** The id a card gets once `baseId` is stored for it (cloze cards share their line's id). */
export function durableIdFor(target: ParsedCard, baseId: string): string {
  return target.kind === "cloze" ? `${baseId}-c${target.clozeNumber}` : baseId;
}

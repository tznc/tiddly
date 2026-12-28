/**
 * Finds flashcards in a tiddler:
 * - inline: a `question :: answer` line;
 * - definition: a `; question` line followed by `: answer` lines (a TiddlyWiki definition list);
 * - cloze: a line with `{{c1::hidden}}` deletions, one card per cloze number; in an Anki import the
 *   answer also shows the lines after it;
 * - note: the whole tiddler (title asks, text answers) when its `flashcard` field is `yes`;
 * - outline: an outline line, which is a title with no text, that reads `question :: answer`.
 * Only prose notes hold cards, see `PROSE_TYPES`. Code blocks, comments and headings hold none,
 * see `readableLines`, unless the line has a reviewed card's marker. Inline
 * code and link text can hold a cloze, but their `::` splits no line.
 *
 * A card's id is durable: at the first review of a card in a note, every card line there gets a
 * random id, kept in a hidden `<!--srs:id-->` marker at the end of the line (or the `srs-id` field
 * for a whole-tiddler or outline card). One write, so a quick review session changes the note only once.
 * The other lines get a pending id: its card counts as reviewed only once it has a state.
 * In a table row that is inside the last cell, and before a Markdown hard line break.
 * The marker is read anywhere on the line, because text can be typed after it. Of several, say after
 * lines are joined, the first reviewed one counts. Edits to the question or answer keep the id, so
 * they keep the schedule. Before that, a card has a
 * provisional id (`p…`), derived from its text, that nothing is stored under.
 */

import { OUTLINE_PARENT_FIELD } from "../tiddly-bullets/bullets-core";
import { clozeNumbers, maskCloze, revealCloze, stripCloze } from "./cloze";

export const FLASHCARD_FIELD = "flashcard" as const;
export const ID_FIELD = "srs-id" as const;

export interface ParsedCard {
  id: string;
  /** True once the id is stored in the tiddler; false for a provisional id. */
  durable: boolean;
  source: string;
  kind: "inline" | "definition" | "cloze" | "note" | "outline";
  /** The cloze number this card asks, for cloze cards. */
  clozeNumber?: number;
  question: string;
  answer: string;
  /** Line that holds (or will hold) the id marker; -1 for a card kept in the id field. */
  line: number;
}

// Not before a backtick: that is a marker quoted as code.
const MARKER = /\s*<!--srs:([0-9a-z]+)-->(?!`)/g;
// What must stay at the end of a line: a table row's closing pipe (with merged cells and the row
// type), or else a hard line break (an odd backslash with the space before it, or spaces).
const TABLE_ROW = /^[\s>]*\|/;
const ROW_END = /\s*(?:\|\s*[<>~]\s*)*\|[cfhk]?\s*$/;
const LINE_END = /(?:\s*(?<!\\)(?:\\\\)*\\|\s*)$/;
// An id written for a card not graded yet: "n" and 10 more. No other id is that shape.
const PENDING = /^n[0-9a-z]{10}$/;
const INLINE = /^(.*\S)\s+::\s+(\S.*)$/;
// A backtick fence has no backtick after it: "```a```" is inline code.
const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
// On one line: a code span, a comment, <pre>, [[link]] or [ext[link]], and a Markdown [link](url).
const HIDDEN = /(`+)(?:(?!\1).)+\1|<!--.*?-->|<pre\b.*?<\/pre>|\[(?:ext|img[^[\]]*)?\[.*?\]\]|\[[^[\]]*\]\([^()]*\)/g;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
// A definition's answer can follow its term on one line, after a <br>.
const ANSWER_BREAK = /<br\s*\/?>\s*(?=:)/i;
const ONLY_BREAKS = /^\s*(?:<br\s*\/?>\s*)*$/i;
/** Note types that hold prose. An id marker would break data such as JSON or a drawing. */
const PROSE_TYPES = new Set([
  "",
  "text/vnd.tiddlywiki",
  "text/x-markdown",
  "text/markdown",
  "text/plain",
  "text/x-org",
]);

/** `text` with every match of `HIDDEN` that `hides` accepts turned into x's of the same length. */
function blank(text: string, hides: (hidden: string) => boolean = () => true): string {
  return text.replace(HIDDEN, (hidden) => (hides(hidden) ? "x".repeat(hidden.length) : hidden));
}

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

export const pendingCardId = () => `n${newCardId()}`;

/** The line ids of the cards that have a state: cloze cards share their line's id. */
export function reviewedLineIds(cardIds: Iterable<string>): Set<string> {
  return new Set(Array.from(cardIds, (id) => id.replace(/-c\d+$/, "")));
}

/** True for a marker that stands for a reviewed card. */
function isReviewed(id: string | undefined, reviewed: ReadonlySet<string>): boolean {
  return Boolean(id) && (!PENDING.test(id!) || reviewed.has(id!));
}

/** The first id of a reviewed card, else the first id. */
function pickId(ids: (string | undefined)[], reviewed: ReadonlySet<string>): string | undefined {
  return ids.find((id) => isReviewed(id, reviewed)) ?? ids.find(Boolean);
}

function splitMarker(line: string, reviewed: ReadonlySet<string> = new Set()): { content: string; id?: string } {
  const ids = Array.from(line.matchAll(MARKER), (match) => match[1]);
  return { content: line.replace(MARKER, ""), id: pickId(ids, reviewed) };
}

/**
 * What of each line, without its marker, can hold a card: the line with comments and <pre> blanked
 * out, cut where one opens that ends on a later line. Null for a line of code, a comment or a
 * heading. A reviewed card's line, outside a fence, is returned whole if it would otherwise lose a
 * card.
 */
function readableLines(lines: string[], type: string, reviewed: ReadonlySet<string> = new Set()): (string | null)[] {
  const markdown = type === "text/markdown" || type === "text/x-markdown";
  let heading: RegExp | undefined;
  if (markdown) heading = /^ {0,3}#{1,6}(?:\s|$)/;
  else if (type === "" || type === "text/vnd.tiddlywiki") heading = /^\s*!/;
  else if (type === "text/x-org") heading = /^\*+\s/;
  const contents = lines.map((line) => splitMarker(line).content);
  const closedAfter = (i: number, end: string) => contents.slice(i + 1).some((line) => line.includes(end));
  let closer = ""; // ends the open comment, <pre> or $$$ block
  let fence = ""; // the open code fence
  let plainFence = false; // a marker inside ``` or ~~~ is a quoted example
  let inList = false;
  let codeCanStart = true; // Markdown indented code cannot interrupt a paragraph

  const read = (content: string, i: number): string | null => {
    let from = 0;
    if (closer) {
      const at = content.indexOf(closer);
      if (at < 0) return null;
      from = at + closer.length;
      closer = "";
    } else if (fence) {
      const end = content.trim();
      if (end.startsWith(fence) && end === end[0]!.repeat(end.length)) fence = "";
      return null;
    } else {
      fence = FENCE.exec(content)?.[1] ?? "";
      if (fence) return null;
      if (content.startsWith("$$$") && closedAfter(i, "$$$")) {
        closer = "$$$";
        return null;
      }
      const blank = !content.trim();
      const indented = /^(?: {4}|\t)/.test(content);
      if (markdown) {
        if (indented && codeCanStart && !inList && !blank) return null;
        if (LIST_ITEM.test(content)) inList = true;
        else if (codeCanStart && !indented && !blank) inList = false;
        codeCanStart = blank;
      }
      if (heading?.test(content)) {
        codeCanStart = true;
        inList = false;
        return null;
      }
    }
    const rest = content.slice(from);
    const shown = "x".repeat(from) + blank(rest, (hidden) => hidden.startsWith("<"));
    // Searched with code and links blanked too: a "<!--" quoted there opens nothing.
    const opened = /<!--|<pre\b/.exec("x".repeat(from) + blank(rest));
    const end = opened?.[0] === "<!--" ? "-->" : "</pre>";
    if (!opened || !closedAfter(i, end)) return shown;
    closer = end;
    return shown.slice(0, opened.index);
  };

  return lines.map((line, i) => {
    const toggles = /^\s*(```|~~~)/.test(line);
    if (toggles) plainFence = !plainFence;
    const { content, id } = splitMarker(line, reviewed);
    const shown = read(content, i);
    const lost =
      !shown ||
      clozeNumbers(shown).length < clozeNumbers(content).length ||
      !(shown.startsWith(";") || INLINE.test(shown) || clozeNumbers(shown).length);
    return isReviewed(id, reviewed) && lost && !plainFence && !toggles ? content : shown;
  });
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

export function parseCards(
  title: string,
  fields: Record<string, unknown>,
  reviewed: ReadonlySet<string> = new Set(),
): ParsedCard[] {
  if (!PROSE_TYPES.has(String(fields.type ?? ""))) return [];
  const text = typeof fields.text === "string" ? fields.text : "";
  const fieldId = typeof fields[ID_FIELD] === "string" && fields[ID_FIELD] ? (fields[ID_FIELD] as string) : undefined;
  if (
    String(fields[FLASHCARD_FIELD] ?? "")
      .trim()
      .toLowerCase() === "yes"
  ) {
    return text.trim() ? [card(title, "note", title, text.trim(), -1, fieldId)] : [];
  }
  // An outline line has only a title, so its card is read from that.
  if (fields[OUTLINE_PARENT_FIELD] !== undefined && !text.trim()) {
    const inline = INLINE.exec(blank(title));
    if (!inline) return [];
    const question = title.slice(0, inline[1]!.length).trim();
    return [card(title, "outline", question, title.slice(-inline[2]!.length).trim(), -1, fieldId)];
  }

  const cards: ParsedCard[] = [];
  const lines = text.split(/\r?\n/);
  const readable = readableLines(lines, String(fields.type ?? ""), reviewed);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    const shown = readable[i];
    if (shown == null || !raw.trim()) continue;
    const marked = splitMarker(raw, reviewed);
    const { id } = marked;
    const content = marked.content.slice(0, shown.length);

    if (content.startsWith(";")) {
      const [term = "", ...sameLine] = content.split(ANSWER_BREAK);
      const answer = sameLine.map((part) => part.slice(1).trim());
      const ids = [id];
      const line = i;
      let gap = false;
      // The editor saves a blank line between the term and each answer.
      for (let next = i + 1; next < lines.length; next += 1) {
        const following = lines[next] ?? "";
        if (ONLY_BREAKS.test(following)) {
          gap = true;
          continue;
        }
        if (!following.startsWith(":")) break;
        // After a blank line, a reviewed cloze or `::` card on a ":" line stays its own card.
        const part = splitMarker(following.slice(1), reviewed);
        const ownCard = INLINE.test(part.content) || clozeNumbers(part.content).length;
        if (gap && ownCard && isReviewed(part.id, reviewed)) break;
        i = next;
        // An earlier Anki import put the marker after the last answer line.
        answer.push(part.content.trim());
        ids.push(part.id);
      }
      // The editor saves Shift+Enter as <br>, or as a backslash in Markdown.
      const question = term
        .slice(1)
        .replace(/(?:<br\s*\/?>|(?<![\\\s])\\)\s*$/i, "")
        .trim();
      if (question && answer.length)
        cards.push(card(title, "definition", question, answer.join("\n\n"), line, pickId(ids, reviewed)));
      continue;
    }

    const numbers = clozeNumbers(shown);
    if (numbers.length) {
      // An Anki import writes the note's other fields on the lines after its cloze line.
      let extra = "";
      if (fields["anki-note-id"]) {
        let end = i + 1;
        while (end < lines.length && !clozeNumbers(readable[end] ?? "").length) end += 1;
        const after = lines.slice(i + 1, end).map((line) => splitMarker(line).content);
        extra = after.join("\n").replace(/^\s*\n|\s+$/g, "");
      }
      const styled = !["text/plain", "text/x-org"].includes(String(fields.type));
      for (const n of numbers) {
        const answer = revealCloze(content.trim(), n, styled) + (extra && `\n\n${extra}`);
        cards.push({
          ...card(title, "cloze", maskCloze(content.trim(), n, styled), answer, i, id && `${id}-c${n}`),
          ...(id ? {} : { id: provisionalId(title, `${stripCloze(content)}\u0000c${n}`) }),
          clozeNumber: n,
        });
      }
      continue;
    }

    // A reviewed card keeps a `::` that is in code.
    const inline = INLINE.exec(blank(shown)) ?? (isReviewed(id, reviewed) ? INLINE.exec(shown) : null);
    if (inline) {
      // Matched on the blanked line, read from the real one: both are the same length.
      const question = content.slice(0, inline[1]!.length).trim();
      const answer = content.slice(-inline[2]!.length).trim();
      cards.push(card(title, "inline", question, answer, i, id));
    }
  }
  return cards;
}

/** The tiddler's fields with `id` stored for `target`: a marker on its line, or the id field. */
export function withCardId(fields: Record<string, unknown>, target: ParsedCard, id: string): Record<string, unknown> {
  if (target.line < 0) return { ...fields, [ID_FIELD]: id };
  const lines = String(fields.text ?? "").split(/\r?\n/);
  const { content: whole } = splitMarker(lines[target.line] ?? "");
  // A comment that goes on to later lines stays after the marker, which would otherwise close it.
  const shown = readableLines(lines, String(fields.type ?? ""))[target.line];
  const content = whole.slice(0, shown?.length ?? whole.length);
  const rowEnd = TABLE_ROW.test(content) ? content.search(ROW_END) : -1;
  const end = rowEnd < 0 ? content.search(LINE_END) : rowEnd;
  lines[target.line] =
    `${content.slice(0, end).trimEnd()} <!--srs:${id}-->${content.slice(end)}${whole.slice(content.length)}`;
  return { ...fields, text: lines.join("\n") };
}

/** Each card with a key that a note and its draft share: its provisional id and place among equals. */
export function keyedCards(cards: ParsedCard[]): [string, ParsedCard][] {
  const seen = new Map<string, number>();
  return cards.map((each) => {
    const place = seen.get(each.id) ?? 0;
    seen.set(each.id, place + 1);
    return [`${each.id}/${place}`, each];
  });
}

/** The id a card gets once `baseId` is stored for it (cloze cards share their line's id). */
export function durableIdFor(target: ParsedCard, baseId: string): string {
  return target.kind === "cloze" ? `${baseId}-c${target.clozeNumber}` : baseId;
}

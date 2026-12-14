/**
 * Finds flashcards in a tiddler. Two forms:
 * - inline: a `question :: answer` line, or a question line, a lone `?` line, then answer lines
 *   up to the next blank line;
 * - note: the whole tiddler (title asks, text answers) when its `flashcard` field is `yes`.
 * A card's id hashes its source title and question, so editing the answer keeps its schedule.
 */

export const FLASHCARD_FIELD = "flashcard" as const;

export interface ParsedCard {
  id: string;
  source: string;
  kind: "inline" | "note";
  question: string;
  answer: string;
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

export function cardId(source: string, question: string): string {
  return hash(`${source}\u0000${question.trim()}`);
}

const INLINE = /^(.*\S)\s+::\s+(\S.*)$/;
const FENCE = /^\s*(```|~~~)/;

function card(source: string, kind: ParsedCard["kind"], question: string, answer: string): ParsedCard {
  return { id: cardId(source, question), source, kind, question, answer };
}

export function parseCards(title: string, fields: Record<string, unknown>): ParsedCard[] {
  const text = typeof fields.text === "string" ? fields.text : "";
  if (String(fields[FLASHCARD_FIELD] ?? "").trim().toLowerCase() === "yes") {
    return text.trim() ? [card(title, "note", title, text.trim())] : [];
  }

  const cards: ParsedCard[] = [];
  const lines = text.split(/\r?\n/);
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line.trim()) continue;

    const inline = INLINE.exec(line);
    if (inline) {
      cards.push(card(title, "inline", inline[1]!.trim(), inline[2]!.trim()));
      continue;
    }

    if (lines[i + 1]?.trim() === "?") {
      const answer: string[] = [];
      let j = i + 2;
      while (j < lines.length && lines[j]!.trim()) {
        answer.push(lines[j]!);
        j += 1;
      }
      if (answer.length) cards.push(card(title, "inline", line.trim(), answer.join("\n")));
      i = j;
    }
  }
  return cards;
}

/** Pure helpers for searching a PDF's text, page by page. */

type TextItem = { str?: string; hasEOL?: boolean; type?: string };

/** A page's text from pdf.js `getTextContent().items`: items joined by spaces, lines by newlines. */
export const pageText = (items: TextItem[]): string => {
  let out = "";
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    if (out && !out.endsWith("\n")) out += " ";
    out += item.str;
    if (item.hasEOL) out += "\n";
  }
  return out.replace(/ +/g, " ").trim();
};

export type Match = { page: number; index: number };

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, " ");

/** Every case-insensitive hit of `query`, as 1-based page numbers and offsets. */
export const findMatches = (texts: string[], query: string): Match[] => {
  const needle = fold(query).trim();
  if (!needle) return [];
  const out: Match[] = [];
  texts.forEach((text, i) => {
    const hay = fold(text);
    for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
      out.push({ page: i + 1, index: at });
    }
  });
  return out;
};

/**
 * Whether a text-layer span is part of a hit: it contains the query, or (when the query runs over
 * several spans) it lies inside the query or overlaps its start or end by 3+ characters.
 */
export const matchesSpan = (spanText: string, query: string): boolean => {
  const span = fold(spanText).trim();
  const needle = fold(query).trim();
  if (!span || !needle) return false;
  if (span.includes(needle) || (span.length >= 3 && needle.includes(span))) return true;
  // The hit starts at the end of this span, or ends at the start of it.
  for (let n = 3; n < needle.length; n += 1) {
    if (span.endsWith(needle.slice(0, n)) || span.startsWith(needle.slice(-n))) return true;
  }
  return false;
};

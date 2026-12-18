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

export type SpanRange = { span: number; start: number; end: number };

/**
 * The exact characters of each hit of `query` in a page's text-layer spans: one list of
 * `[start, end)` ranges per hit, split where a hit runs across spans. Matching ignores case,
 * treats whitespace runs as one space, and reads the gap between two spans as a space.
 */
export const hitRanges = (spans: string[], query: string): SpanRange[][] => {
  const needle = fold(query).trim();
  if (!needle) return [];
  // The page as one folded string, with the span and offset each character came from.
  let hay = "";
  const from: ({ span: number; offset: number } | null)[] = [];
  spans.forEach((text, span) => {
    if (hay && !hay.endsWith(" ")) {
      hay += " ";
      from.push(null);
    }
    for (let offset = 0; offset < text.length; offset += 1) {
      const isSpace = /\s/.test(text[offset]);
      if (isSpace && (hay === "" || hay.endsWith(" "))) continue;
      for (const char of isSpace ? " " : text[offset].toLowerCase()) {
        hay += char;
        from.push({ span, offset });
      }
    }
  });
  const hits: SpanRange[][] = [];
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
    const ranges: SpanRange[] = [];
    for (const source of from.slice(at, at + needle.length)) {
      if (!source) continue;
      const last = ranges[ranges.length - 1];
      if (last?.span === source.span) last.end = source.offset + 1;
      else ranges.push({ span: source.span, start: source.offset, end: source.offset + 1 });
    }
    hits.push(ranges);
  }
  return hits;
};

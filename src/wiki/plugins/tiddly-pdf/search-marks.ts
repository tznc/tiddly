import { hitRanges } from "./search-core";

/** Each span's own text, kept outside the DOM so pdf.js's text-layer markup stays as it made it. */
const original = new WeakMap<HTMLElement, string>();

/**
 * Wraps the characters of each hit of `query` in the page's text-layer spans in a
 * `<mark class="tiddly-pdf-hit">`; hit number `current` on this page also gets `is-current`.
 * Spans are reset to their own text first, so a cleared or changed search leaves no marks.
 */
export const markHits = (spans: HTMLElement[], query: string, current: number): void => {
  const texts = spans.map((span) => {
    if (!original.has(span)) original.set(span, span.textContent ?? "");
    const text = original.get(span) as string;
    if (span.childElementCount) span.textContent = text;
    return text;
  });
  if (!query.trim()) return;
  const bySpan = new Map<number, { start: number; end: number; current: boolean }[]>();
  hitRanges(texts, query).forEach((hit, index) => {
    for (const { span, start, end } of hit) {
      bySpan.set(span, [...(bySpan.get(span) ?? []), { start, end, current: index === current }]);
    }
  });
  for (const [index, ranges] of bySpan) {
    const text = texts[index];
    const parts: Node[] = [];
    let at = 0;
    for (const { start, end, current: isCurrent } of ranges) {
      if (start > at) parts.push(document.createTextNode(text.slice(at, start)));
      const mark = document.createElement("mark");
      mark.className = isCurrent ? "tiddly-pdf-hit is-current" : "tiddly-pdf-hit";
      mark.textContent = text.slice(start, end);
      parts.push(mark);
      at = end;
    }
    if (at < text.length) parts.push(document.createTextNode(text.slice(at)));
    spans[index].replaceChildren(...parts);
  }
};

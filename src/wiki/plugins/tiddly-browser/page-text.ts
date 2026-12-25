/** The text of a page as numbered lines, and the way from a selection to a reference and back. */
import type { PageRef, Quote } from "./page-ref";

/** Marks our own elements on a page. */
export const OWN_ATTRIBUTE = "data-tiddly-browser";

const SKIPPED = `script,style,noscript,template,textarea,select,[${OWN_ATTRIBUTE}]`;
const BLOCKS = new Set(
  (
    "ADDRESS ARTICLE ASIDE BLOCKQUOTE BODY BR CAPTION DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER " +
    "FORM H1 H2 H3 H4 H5 H6 HEADER HR LEGEND LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TR UL"
  ).split(" "),
);
/** Longest part of a quote that a link spells out. */
const PART = 60;
const CONTEXT = 30;

export type PageIndex = {
  /** One line per block of text, with runs of white space as one space. */
  text: string;
  /** The page's text between two offsets into `text`. */
  range: (start: number, end: number) => Range;
  /** The offset of the first character at or after a point, or `text.length`. */
  offsetOf: (node: Node, offset: number) => number;
  /** Start and end of a line in `text`, from 1. */
  line: (number: number) => [number, number] | null;
  lineAt: (offset: number) => number;
};

const isHidden = (element: Element): boolean =>
  element.matches(SKIPPED) || (element as { checkVisibility?: () => boolean }).checkVisibility?.() === false;

export const indexPage = (root: Element): PageIndex => {
  const doc = root.ownerDocument;
  let text = "";
  const nodes: Text[] = [];
  const nodeOf: number[] = [];
  const offsetIn: number[] = [];
  /** What the next character needs before it. */
  let gap: "" | " " | "\n" = "";

  const add = (char: string, node: number, offset: number) => {
    if (gap && text) {
      text += gap;
      nodeOf.push(node);
      offsetIn.push(offset);
    }
    gap = "";
    text += char;
    nodeOf.push(node);
    offsetIn.push(offset);
  };

  const walk = (element: Element, isCode: boolean) => {
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const data = (child as Text).data;
        const node = nodes.push(child as Text) - 1;
        for (let i = 0; i < data.length; i++) {
          if (!/\s/.test(data[i])) add(data[i], node, i);
          else if (isCode && data[i] === "\n") gap = "\n";
          else gap ||= " ";
        }
      } else if (child.nodeType === Node.ELEMENT_NODE && !isHidden(child as Element)) {
        const { tagName } = child as Element;
        const isBlock = BLOCKS.has(tagName);
        if (isBlock) gap = "\n";
        else if (tagName === "TD" || tagName === "TH") gap ||= " ";
        walk(child as Element, isCode || tagName === "PRE");
        if (isBlock) gap = "\n";
      }
    }
  };
  walk(root, false);

  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const lineAt = (offset: number): number => {
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (starts[middle] <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };

  return {
    text,
    lineAt,
    line: (number) =>
      text && number >= 1 && number <= starts.length
        ? [starts[number - 1], number < starts.length ? starts[number] - 1 : text.length]
        : null,
    range: (start, end) => {
      const range = doc.createRange();
      range.setStart(nodes[nodeOf[start]], offsetIn[start]);
      range.setEnd(nodes[nodeOf[end - 1]], offsetIn[end - 1] + 1);
      return range;
    },
    offsetOf: (node, offset) => {
      const point = doc.createRange();
      point.setStart(node, offset);
      let [low, high] = [0, text.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        // -1: the character is before the point.
        if (point.comparePoint(nodes[nodeOf[middle]], offsetIn[middle]) < 0) low = middle + 1;
        else high = middle;
      }
      return low;
    },
  };
};

const flat = (text: string): string => text.replace(/\n/g, " ");

/** Of equal passages, the one nearest to `line`. */
const findQuote = (index: PageIndex, { start, end, prefix, suffix }: Quote, line = 1): [number, number] | null => {
  const text = flat(index.text);
  const distance = (offset: number) => Math.abs(index.lineAt(offset) - line);
  let best: [number, number] | null = null;
  for (let from = text.indexOf(start); from >= 0; from = text.indexOf(start, from + 1)) {
    if (prefix && !text.slice(0, from).trimEnd().endsWith(prefix)) continue;
    let to = from + start.length;
    if (end) {
      const last = text.indexOf(end, to);
      if (last < 0) break;
      to = last + end.length;
    }
    if (
      suffix &&
      !text
        .slice(to, to + suffix.length + 1)
        .trimStart()
        .startsWith(suffix)
    )
      continue;
    if (best && distance(from) >= distance(best[0])) break;
    best = [from, to];
  }
  return best;
};

/** Where a reference points on this page: its text, or its lines when the text is gone. */
export const locate = (index: PageIndex, { quote, lines }: Omit<PageRef, "url"> & { url?: string }): Range | null => {
  const found = quote && findQuote(index, quote, lines?.[0]);
  if (found) return index.range(...found);
  const [first, last] = [lines && index.line(lines[0]), lines && index.line(lines[1])];
  return first && last ? index.range(first[0], last[1]) : null;
};

/** The first words of a line, up to `max` characters. A longer word is cut. */
const head = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max);
  return text.slice(0, cut > 0 ? cut : max);
};
const tail = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.indexOf(" ", text.length - max);
  return cut >= 0 ? text.slice(cut + 1) : text.slice(-max);
};

export type Place = { text: string; quote: Quote; lines: [number, number] };

export const describeRange = (index: PageIndex, range: Range): Place | null => {
  let start = index.offsetOf(range.startContainer, range.startOffset);
  let end = index.offsetOf(range.endContainer, range.endOffset);
  while (start < end && /\s/.test(index.text[start])) start++;
  while (end > start && /\s/.test(index.text[end - 1])) end--;
  if (start >= end) return null;
  const text = index.text.slice(start, end);
  const parts = text.split("\n");
  const quote: Quote = { start: parts[0] };
  if (parts.length > 1 || text.length > 2 * PART) {
    quote.start = head(parts[0], PART);
    quote.end = tail(parts[parts.length - 1], PART);
  }
  const lines: [number, number] = [index.lineAt(start), index.lineAt(end - 1)];
  const found = findQuote(index, quote);
  if (found?.[0] !== start || found[1] !== end) {
    const [lineStart] = index.line(lines[0]) as [number, number];
    const [, lineEnd] = index.line(lines[1]) as [number, number];
    const prefix = tail(index.text.slice(lineStart, start).trim(), CONTEXT);
    const suffix = head(index.text.slice(end, lineEnd).trim(), CONTEXT);
    if (prefix) quote.prefix = prefix;
    if (suffix) quote.suffix = suffix;
  }
  return { text, quote, lines };
};

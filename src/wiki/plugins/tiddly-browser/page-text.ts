/** The text of a page, one line per block, and the way from a selection to a reference and back. */
import { trimHalves, type PageRef, type Quote } from "./page-ref";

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
    // Something inside an invisible element can be visible, so only its own text is left out.
    const isVisible = getComputedStyle(element).visibility === "visible";
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (!isVisible) continue;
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

  return {
    text,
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

const findQuote = (index: PageIndex, { start, end, prefix, suffix }: Quote): [number, number] | null => {
  const text = flat(index.text);
  // A page can be long and repeat itself, so nothing here copies the text or searches a part of it twice.
  const isSpace = (at: number) => /\s/.test(text.charAt(at));
  const isPreceded = (from: number) => {
    let at = from;
    while (at > 0 && isSpace(at - 1)) at--;
    return !prefix || text.endsWith(prefix, at);
  };
  const isFollowed = (to: number) => {
    let at = to;
    while (isSpace(at)) at++;
    return !suffix || text.startsWith(suffix, at);
  };
  // The end words may also occur inside the passage. Only a start whose first end does not fit looks further, and
  // the shortest such passage wins, so that it does not run on from an earlier block of the page.
  let longer: [number, number] | null = null;
  // Where `end` comes next after a start, and where it next comes with the suffix after it. Both only move forward.
  let next = -1;
  let fit = -2;
  for (let from = text.indexOf(start); from >= 0; from = text.indexOf(start, from + 1)) {
    if (!isPreceded(from)) continue;
    const to = from + start.length;
    if (!end) {
      if (isFollowed(to)) return [from, to];
      continue;
    }
    if (next < to) next = text.indexOf(end, to);
    if (next < 0) break;
    if (fit !== -1 && fit < next) {
      fit = next;
      while (fit >= 0 && !isFollowed(fit + end.length)) fit = text.indexOf(end, fit + 1);
    }
    if (fit === next) return [from, fit + end.length];
    if (fit >= 0 && (!longer || fit + end.length - from < longer[1] - longer[0])) longer = [from, fit + end.length];
  }
  return longer;
};

/** Where a reference points on this page. */
export const locate = (index: PageIndex, { quote }: Pick<PageRef, "quote">): Range | null => {
  const found = quote && findQuote(index, quote);
  return found ? index.range(...found) : null;
};

/** The start and end of the line that holds a character. */
const lineAround = (text: string, offset: number): [number, number] => {
  const end = text.indexOf("\n", offset);
  return [text.lastIndexOf("\n", offset) + 1, end < 0 ? text.length : end];
};

/** The word that holds a character, or that character. Browsers do not follow a link to a part of a word. */
const wordAround = (text: string, offset: number): [number, number] => {
  const [lineStart, lineEnd] = lineAround(text, offset);
  const words = new Intl.Segmenter(undefined, { granularity: "word" }).segment(text.slice(lineStart, lineEnd));
  const word = words.containing(offset - lineStart);
  if (!word?.isWordLike) return [offset, offset + 1];
  return [lineStart + word.index, lineStart + word.index + word.segment.length];
};

/** The first words of a line, up to `max` characters. A longer word is cut. */
const head = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max);
  return trimHalves(text.slice(0, cut > 0 ? cut : max));
};
const tail = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.indexOf(" ", text.length - max);
  return trimHalves(cut >= 0 ? text.slice(cut + 1) : text.slice(-max));
};

export type Place = { text: string; quote: Quote };

export const describeRange = (index: PageIndex, range: Range): Place | null => {
  let start = index.offsetOf(range.startContainer, range.startOffset);
  let end = index.offsetOf(range.endContainer, range.endOffset);
  while (start < end && /\s/.test(index.text[start])) start++;
  while (end > start && /\s/.test(index.text[end - 1])) end--;
  if (start >= end) return null;
  [start] = wordAround(index.text, start);
  [, end] = wordAround(index.text, end - 1);
  const text = index.text.slice(start, end);
  const parts = text.split("\n");
  const quote: Quote = { start: parts[0] };
  if (parts.length > 1 || text.length > 2 * PART) {
    quote.start = head(parts[0], PART);
    quote.end = tail(parts[parts.length - 1], PART);
  }
  const found = findQuote(index, quote);
  if (found?.[0] !== start || found[1] !== end) {
    // A passage that fills its line is told apart by the line before and the line after.
    const before = index.text.slice(0, start).trimEnd();
    const after = index.text.slice(end).trimStart();
    const prefix = tail(before.slice(before.lastIndexOf("\n") + 1), CONTEXT);
    const suffix = head(after.split("\n", 1)[0], CONTEXT);
    if (prefix) quote.prefix = prefix;
    if (suffix) quote.suffix = suffix;
  }
  return { text, quote };
};

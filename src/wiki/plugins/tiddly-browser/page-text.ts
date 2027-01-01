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
/** Most context a link takes on each side to tell repeated blocks apart. It ends up in a note. */
const MAX_CONTEXT = 300;

/** Part of a quote. Code is as the page wrote it, other text has one line per block. */
export type Block = { text: string; isCode: boolean };

export type PageIndex = {
  /** One line per block of text, with runs of white space as one space. */
  text: string;
  /** The same text on one line, once a search made it. */
  flat?: string;
  /** The page's text between two offsets into `text`. */
  range: (start: number, end: number) => Range;
  /** The offset of the first character at or after a point, or `text.length`. */
  offsetOf: (node: Node, offset: number) => number;
  /** For a character of code: which `<pre>` holds it, and the white space written before it. */
  code: ([pre: Element, space: string] | undefined)[];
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
  const code: PageIndex["code"] = [];
  let space = "";

  const add = (char: string, node: number, offset: number, pre?: Element) => {
    if (gap && text) {
      text += gap;
      nodeOf.push(node);
      offsetIn.push(offset);
    }
    gap = "";
    if (pre) code[text.length] = [pre, space];
    space = "";
    text += char;
    nodeOf.push(node);
    offsetIn.push(offset);
  };

  const walk = (element: Element, pre?: Element) => {
    // Something inside an invisible element can be visible, so only its own text is left out.
    const isVisible = getComputedStyle(element).visibility === "visible";
    for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (!isVisible) continue;
        const data = (child as Text).data;
        const node = nodes.push(child as Text) - 1;
        for (let i = 0; i < data.length; i++) {
          if (!/\s/.test(data[i])) add(data[i], node, i, pre);
          else {
            // A non-breaking space that indents code is meant as a space.
            if (pre) space += data[i] === "\u00a0" ? " " : data[i];
            if (pre && data[i] === "\n") gap = "\n";
            else gap ||= " ";
          }
        }
      } else if (child.nodeType === Node.ELEMENT_NODE && !isHidden(child as Element)) {
        const { tagName } = child as Element;
        const isBlock = BLOCKS.has(tagName);
        if (isBlock) gap = "\n";
        else if (tagName === "TD" || tagName === "TH") gap ||= " ";
        if (pre && tagName === "BR") space += "\n";
        if (tagName === "PRE") space = "";
        // In code, a block with no block inside is one line.
        const isLine =
          pre &&
          isBlock &&
          ![...(child as Element).children].some((inner) => inner.tagName !== "BR" && BLOCKS.has(inner.tagName));
        const [before, length] = [space, text.length];
        walk(child as Element, tagName === "PRE" ? (child as Element) : pre);
        // A line with white space only is blank: its spaces are not the indent of the next one.
        if (isLine && text.length === length && space !== before) space = `${before.includes("\n") ? before : "\n"}\n`;
        if (isBlock) gap = "\n";
      }
    }
  };
  walk(root);

  return {
    text,
    code,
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
  const text = (index.flat ??= flat(index.text));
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

/** The text between two offsets, with code apart. Undefined when it holds none. */
const blocksOf = ({ text, code }: PageIndex, start: number, end: number): Block[] | undefined => {
  const blocks: Block[] = [];
  let last: Element | undefined;
  let gap = "";
  for (let i = start; i < end; i++) {
    const char = text[i];
    if (char === " " || char === "\n") {
      gap = char;
      continue;
    }
    const [pre, space = ""] = code[i] ?? [];
    const block = blocks[blocks.length - 1];
    if (block && pre === last) {
      // A line that the page draws with an element of its own has no newline written in it.
      block.text += pre ? `${gap === "\n" && !space.includes("\n") ? "\n" : ""}${space}${char}` : gap + char;
    } else {
      const startsLine = i === 0 || text[i - 1] === "\n" || space.includes("\n");
      const indent = pre && startsLine ? space.slice(space.lastIndexOf("\n") + 1) : "";
      blocks.push({ text: indent + char, isCode: Boolean(pre) });
    }
    last = pre;
    gap = "";
  }
  return blocks.some(({ isCode }) => isCode) ? blocks : undefined;
};

const isAt = (index: PageIndex, quote: Quote, start: number, end: number): boolean => {
  const found = findQuote(index, quote);
  return found?.[0] === start && found[1] === end;
};

/** The quote with as little more text around it as makes it name this passage, or as it was. */
const widen = (index: PageIndex, quote: Quote, start: number, end: number): Quote => {
  const before = flat(index.text.slice(Math.max(0, start - MAX_CONTEXT - 2), start).trimEnd());
  const after = flat(index.text.slice(end, end + MAX_CONTEXT + 2).trimStart());
  const around = (max: number): Quote => ({ ...quote, prefix: tail(before, max), suffix: head(after, max) });
  const fits = (wider: Quote) => isAt(index, wider, start, end);
  if (!fits(around(MAX_CONTEXT))) return quote;
  // More context only ever rules out more places, so halving finds the least that does.
  let [low, high] = [CONTEXT + 1, MAX_CONTEXT];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (fits(around(middle))) high = middle;
    else low = middle + 1;
  }
  const both = around(low);
  return (
    [
      { ...both, suffix: quote.suffix },
      { ...both, prefix: quote.prefix },
    ].find(fits) ?? both
  );
};

export type Place = { text: string; quote: Quote; blocks?: Block[] };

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
  let quote: Quote = { start: parts[0] };
  if (parts.length > 1 || text.length > 2 * PART) {
    quote.start = head(parts[0], PART);
    quote.end = tail(parts[parts.length - 1], PART);
  }
  if (!isAt(index, quote, start, end)) {
    // A passage that fills its line is told apart by the line before and the line after.
    const before = index.text.slice(0, start).trimEnd();
    const after = index.text.slice(end).trimStart();
    const prefix = tail(before.slice(before.lastIndexOf("\n") + 1), CONTEXT);
    const suffix = head(after.split("\n", 1)[0], CONTEXT);
    if (prefix) quote.prefix = prefix;
    if (suffix) quote.suffix = suffix;
    if (!isAt(index, quote, start, end)) quote = widen(index, quote, start, end);
  }
  const blocks = blocksOf(index, start, end);
  return blocks ? { text, quote, blocks } : { text, quote };
};

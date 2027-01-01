/**
 * Pure data model for tiddly-canvas. No `$tw` globals, so it is unit tested in Node.
 *
 * A canvas is a tiddler tagged CANVAS_TAG with `type: application/json`. Its text is a
 * TiddlyWiki data tiddler that maps each placed tiddler's title to "x,y", so
 * `[[Thesis map]indexes[]]` lists the members and `getindex` reads a position.
 *
 * A link drawn on a canvas is written into the source tiddler's own text, inside one
 * marked block per canvas, so TiddlyWiki backlinks and the graph see it:
 *   <div class="tiddly-canvas-links" data-canvas="Thesis map">[[A]] [[B]]</div>
 * In a Markdown note the block is a paragraph, so that the note stays plain Markdown:
 *   Canvas links (Thesis map): [A](<#A>) [B](<#B>)
 * The rich editor puts what is typed after the last link into its label, so a label other than the
 * title is kept as written, and stays in the note as text when its link goes.
 */

import { notePreview } from "../lib/snippet";
import {
  decodeTitle,
  escapeMarkdown,
  MARKDOWN_SYNTAX,
  unescapeMarkdown,
  WIKITEXT_SYNTAX,
} from "../tiddly-board/board-core";

export const CANVAS_TAG = "$:/tags/Canvas" as const;
export const CANVAS_LINKS_CLASS = "tiddly-canvas-links" as const;
/** Holds the title of the canvas open beside the story river; empty when the pane is closed. */
export const CANVAS_OPEN_STATE_TITLE = "$:/state/tiddly-canvas/open" as const;
/** A tiddler title written here pans the open canvas to that card; the pane clears it. */
export const CANVAS_LOCATE_STATE_TITLE = "$:/state/tiddly-canvas/locate" as const;
export const CANVAS_PANE_TITLE = "$:/plugins/tiddly-app-canvas/ui/Pane" as const;

export type Point = { x: number; y: number };
export type Layout = Record<string, Point>;

const POSITION_RE = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;

/** The data tiddler's entries, or null when the text is no JSON object. Blank text holds none. */
const readEntries = (text: string): Record<string, unknown> | null => {
  if (!text.trim()) return {};
  try {
    const data: unknown = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Positions of the readable entries, or null when the text cannot be read at all. */
export const parseLayout = (text: string): Layout | null => {
  const data = readEntries(text);
  if (!data) return null;
  const layout: Layout = {};
  for (const [title, value] of Object.entries(data)) {
    const match = typeof value === "string" ? value.match(POSITION_RE) : null;
    if (match) layout[title] = { x: Number(match[1]), y: Number(match[2]) };
  }
  return layout;
};

export const serializeLayout = (layout: Layout): string => {
  const data: Record<string, string> = {};
  for (const [title, { x, y }] of Object.entries(layout)) data[title] = `${x},${y}`;
  return JSON.stringify(data, null, 2);
};

/**
 * The text with `change` applied to its positions. Entries with no readable position stay as they
 * are. Null when there is nothing to write: `change` returned its input, or the text cannot be read.
 */
export const rewriteLayout = (text: string, change: (layout: Layout) => Layout): string | null => {
  const data = readEntries(text);
  const before = parseLayout(text);
  if (!data || !before) return null;
  const after = change(before);
  if (after === before) return null;
  const next = { ...data };
  for (const title of Object.keys(before)) if (!Object.hasOwn(after, title)) delete next[title];
  for (const [title, { x, y }] of Object.entries(after)) next[title] = `${x},${y}`;
  return JSON.stringify(next, null, 2);
};

export const placeNode = (layout: Layout, title: string, point: Point): Layout => ({
  ...layout,
  [title]: { x: Math.round(point.x), y: Math.round(point.y) },
});

export const removeNode = (layout: Layout, title: string): Layout => {
  const { [title]: _removed, ...rest } = layout;
  return rest;
};

export const renameNode = (layout: Layout, from: string, to: string): Layout => {
  if (!(from in layout)) return layout;
  const renamed: Layout = {};
  for (const [title, point] of Object.entries(layout)) renamed[title === from ? to : title] = point;
  return renamed;
};

/** A Markdown link to a note: `<#A b>` as it is written here, or `#A%20b` as the rich editor saves it. */
const MARKDOWN_LINK_RE =
  /(?<!\\)\[((?:\\.|\[\[[^[\]\n]*\]\]|\[[^[\]\n]*\]|[^[\]\\\n])*)\]\((?:<#((?:\\.|[^<>\\\n])*)>|#((?:\\.|[^()\\\s])*))\)/g;
const BLOCK_OPEN = `<div class="${CANVAS_LINKS_CLASS}" data-canvas=`;
const PARAGRAPH_OPEN = "Canvas links (";
/** A renamed title can hold "<div": inside `[[ ]]` it does not end the block. */
const TITLE_TAG = String.raw`(?<=\[\[[^[\]\n]{0,200})<(?=/?div\b(?! class="${CANVAS_LINKS_CLASS}")[^[\]\n]{0,200}\]\])`;
/**
 * The HTML block of a wikitext note, or the line of a Markdown note. The line is the block whatever
 * words it holds, so that a period or a line break typed after the links does not hide it.
 */
const BLOCK_RE = new RegExp(
  [
    `${BLOCK_OPEN}("[^"]*"|'[^']*')>((?:[^<]|<(?!/?div\\b)|${TITLE_TAG})*)</div>`,
    String.raw`^Canvas links \(((?:(?!\):)[^\r\n])*\):[^\r\n]*)`,
  ].join("|"),
  "gm",
);
/**
 * `[[title]]`, `[[label|title]]`, or a `<$link>` with or without a label; a rename writes a title that
 * `[[ ]]` cannot hold as a widget. No part runs past the next opener, so one pass reads any text.
 */
const LINK_RE =
  /\[\[((?:[^[\]|\r\n]|\[(?!\[)|\](?!\]))*)(?:\|((?:[^[\]\r\n]|\[(?!\[)|\](?!\]))*))?\]\]|<\$link to=(?:"""((?:(?!"""(?!")|<\$link)[^\r\n])*)"""|"([^"\r\n]*)"|'([^'\r\n]*)')\s*(?:\/>|>((?:[^<]|<(?!\/?\$link\b))*)<\/\$link>)/g;
/** What would end or split a `[[title]]` link, or stop the block from matching. */
const UNLINKABLE_RE = /\[\[|\]\]|\]$|[|<\r\n]/;
const MARKDOWN_TYPES: unknown[] = ["text/x-markdown", "text/markdown"];
/** Note types whose text can take a link block; in any other (PDF, drawing) it corrupts the file. */
const LINKABLE_TYPES: unknown[] = [undefined, "", "text/vnd.tiddlywiki", ...MARKDOWN_TYPES];

export const canHoldLinks = (type: unknown): boolean => LINKABLE_TYPES.includes(type);
/** A Markdown link holds every title on one line. */
export const canLinkTo = (title: string, type?: unknown): boolean =>
  MARKDOWN_TYPES.includes(type) ? !/[\r\n]/.test(title) : !UNLINKABLE_RE.test(title);

/** A link of a block, at its place in the whole text. `label` is its source, if it says more than the title. */
type Link = { title: string; label?: string; start: number; end: number };
type Block = {
  start: number;
  end: number;
  html: boolean;
  /** As written: the `data-canvas` value, or the rest of the line after "Canvas links (". */
  written: string;
  /** Where the canvas name starts and ends, with the quotes of an attribute. */
  name: [number, number];
  innerStart: number;
  innerEnd: number;
  links: Link[];
};

/** The canvas title as written in `data-canvas`: it cannot hold both kinds of quote, and the label shows it as is. */
const attributeValue = (canvas: string): string =>
  canvas.includes('"') && canvas.includes("'") ? canvas.replaceAll('"', "”") : canvas;

/** Whether an attribute names the canvas. Earlier versions wrote the double quotes of such a name as entities. */
const namesCanvas = (written: string, canvas: string): boolean =>
  written === attributeValue(canvas) || (canvas.includes("'") && written === canvas.replaceAll('"', "&quot;"));

const quotedName = (canvas: string): string => {
  const value = attributeValue(canvas);
  return value.includes('"') ? `'${value}'` : `"${value}"`;
};

/** The text of Markdown source. The rich editor writes "<" and ">" as entities. */
const readMarkdown = (source: string): string =>
  unescapeMarkdown(
    source.replace(/(\\.)|&(lt|gt);/g, (_, escaped, entity) => escaped ?? (entity === "lt" ? "\\<" : "\\>")),
  );

/** The rich editor joins spaces, so names are compared with single ones. */
const spaces = (text: string): string => text.replace(/\s+/g, " ");

const readLinks = (inner: string, at: number, html: boolean): Link[] =>
  Array.from(inner.matchAll(html ? LINK_RE : MARKDOWN_LINK_RE), (match) => {
    const place = { start: at + match.index, end: at + match.index + match[0].length };
    if (html) {
      const title = match[2] ?? match[1] ?? match[3] ?? match[4] ?? match[5];
      return { ...place, title, label: match[2] === undefined ? match[6] : match[1] };
    }
    const title = decodeTitle(unescapeMarkdown(match[2] ?? match[3]));
    return { ...place, title, label: spaces(readMarkdown(match[1])) === spaces(title) ? undefined : match[1] };
  });

/** Every block. The canvas name of a line ends at a "):", and only `findBlock` knows which one. */
const blocksOf = (text: string): Block[] =>
  Array.from(text.matchAll(BLOCK_RE), (match) => {
    const [whole, quoted, inner, line] = match;
    const html = line === undefined;
    const nameStart = match.index + (html ? BLOCK_OPEN : PARAGRAPH_OPEN).length;
    const nameEnd = nameStart + (html ? quoted.length : 0);
    const innerStart = html ? nameEnd + 1 : nameStart;
    const content = html ? inner : line;
    return {
      html,
      written: html ? quoted.slice(1, -1) : line,
      start: match.index,
      end: match.index + whole.length,
      name: [nameStart, nameEnd],
      innerStart,
      innerEnd: innerStart + content.length,
      links: readLinks(content, innerStart, html),
    };
  });

/** The block if it is the line of this canvas, with its name and its content set apart. */
const lineOf = (block: Block, canvas: string): Block | undefined => {
  const wanted = spaces(attributeValue(canvas));
  const { written, innerStart } = block;
  // Source is at most a few times longer than the name it writes, which bounds the search.
  for (let at = written.indexOf("):"); at >= 0 && at <= wanted.length * 6; at = written.indexOf("):", at + 1)) {
    if (spaces(attributeValue(readMarkdown(written.slice(0, at)))) !== wanted) continue;
    return { ...block, name: [innerStart, innerStart + at], innerStart: innerStart + at + 2 };
  }
  return undefined;
};

const findBlock = (text: string, canvas: string): Block | undefined => {
  for (const block of blocksOf(text)) {
    if (!block.html) {
      const line = lineOf(block, canvas);
      if (line) return line;
    } else if (namesCanvas(block.written, canvas)) return block;
  }
  return undefined;
};

/** Puts `to` in place of the characters from `start` to `end`. */
type Edit = [start: number, end: number, to: string];

/** `text` with the edits, given in order. Every change to a block goes through this, so the rest stays as it was. */
const edit = (text: string, edits: Edit[]): string => {
  let next = "";
  let at = 0;
  for (const [start, end, to] of edits) {
    next += text.slice(at, Math.max(at, start)) + to;
    at = Math.max(at, end);
  }
  return next + text.slice(at);
};

/** The words of a link's label, unless it only repeats the title. */
const wordsOf = ({ title, label = "" }: Link): string => (label.trim() === title ? "" : label.trim());

/** Takes one link out of a block and puts `words` in its place. With no words, one space goes with it. */
const cutLink = (text: string, { start, end }: Link, innerStart: number, words: string): Edit => {
  const space = (at: number) => text[at] === " " || text[at] === "\t";
  if (words) return [start, end, words];
  if (space(start - 1)) return [start - 1, end, ""];
  return [start, (start === innerStart || text[start - 1] === "\n") && space(end) ? end + 1 : end, ""];
};

const writeLink = (title: string, html: boolean): string => (html ? WIKITEXT_SYNTAX : MARKDOWN_SYNTAX).writeLink(title);

/** A Markdown link with a label of its own. */
const labelled = (label: string, title: string): string => {
  const plain = MARKDOWN_SYNTAX.writeLink(title);
  return `[${label}]${plain.slice(plain.indexOf("](<#") + 1)}`;
};

/** A Markdown note's old HTML block becomes the line of Markdown links, and keeps its words. */
const toMarkdown = (text: string, block: Block): string => {
  const inner = edit(
    text.slice(block.innerStart, block.innerEnd),
    block.links.map(({ title, label, start, end }): Edit => {
      const link = label === undefined ? MARKDOWN_SYNTAX.writeLink(title) : labelled(label, title);
      return [start - block.innerStart, end - block.innerStart, link];
    }),
  );
  const words = inner
    .trim()
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
  // An attribute wrote the double quotes of a name with both kinds of quote as entities.
  const name = block.written.includes("'") ? block.written.replaceAll("&quot;", '"') : block.written;
  const line = `${PARAGRAPH_OPEN}${escapeMarkdown(name)}): ${words}`;
  const after = text.slice(block.end).replace(/^\s*\n|^[ \t]+/, "");
  return [text.slice(0, block.start).trimEnd(), line, after].filter(Boolean).join("\n\n");
};

/** The text and the canvas's block, ready to change: in a Markdown note an HTML block first becomes a line. */
const openBlock = (text: string, canvas: string, type: unknown): [string, Block | undefined] => {
  const block = findBlock(text, canvas);
  if (!block?.html || !MARKDOWN_TYPES.includes(type)) return [text, block];
  const next = toMarkdown(text, block);
  return [next, findBlock(next, canvas)];
};

/** `text` without the block from `start` to `end`. Lines above and below it stay in paragraphs of their own. */
const dropBlock = (text: string, start: number, end: number): string => {
  const before = text.slice(0, start).trimEnd();
  const rest = text.slice(end);
  const after = rest.replace(/^\s*\n/, "");
  return (before + (before && after !== rest ? "\n\n" : "") + after).trimEnd();
};

export const readCanvasLinks = (text: string, canvas: string): string[] => [
  ...new Set(findBlock(text, canvas)?.links.map((link) => link.title)),
];

export const addCanvasLink = (text: string, canvas: string, target: string, type?: unknown): string => {
  if (!canLinkTo(target, type)) return text;
  if (readCanvasLinks(text, canvas).includes(target)) return text;
  const [source, block] = openBlock(text, canvas, type);
  if (!block) {
    const body = source.trimEnd();
    const link = writeLink(target, !MARKDOWN_TYPES.includes(type));
    const fresh = MARKDOWN_TYPES.includes(type)
      ? `${PARAGRAPH_OPEN}${escapeMarkdown(canvas)}): ${link}`
      : `${BLOCK_OPEN}${quotedName(canvas)}>${link}</div>`;
    return `${body}${body ? "\n\n" : ""}${fresh}`;
  }
  const { html, innerStart, innerEnd, links } = block;
  // In a line after the last link, so that a line break typed at its end stays at the end.
  let at = html ? undefined : links.at(-1)?.end;
  if (at === undefined) {
    let kept = source.slice(innerStart, innerEnd).trimEnd();
    if (!html && kept.endsWith("\\")) kept = kept.slice(0, -1).trimEnd();
    at = innerStart + kept.length;
  }
  const link = writeLink(target, html);
  return edit(source, [[at, at, html && at === innerStart ? link : ` ${link}`]]);
};

export const removeCanvasLink = (text: string, canvas: string, target: string, type?: unknown): string => {
  if (!readCanvasLinks(text, canvas).includes(target)) return text;
  const [source, block] = openBlock(text, canvas, type);
  if (!block) return text;
  const { html, start, end, innerStart, innerEnd } = block;
  const doomed = block.links.filter((link) => link.title === target);
  const next = edit(
    source,
    doomed.map((link) => cutLink(source, link, innerStart, html ? wordsOf(link) : "")),
  );
  const shift = source.length - next.length;
  // In a Markdown note the words of a label follow the block as a paragraph.
  const words = html
    ? ""
    : doomed
        .map((link) => wordsOf(link))
        .filter(Boolean)
        .join("\n\n");
  if (next.slice(innerStart, innerEnd - shift).trim()) {
    return words ? edit(next, [[end - shift, end - shift, `\n\n${words}`]]) : next;
  }
  if (words) return edit(source, [[start, end, words]]);
  return dropBlock(source, start, end);
};

/** Names the canvas by its new title in the links drawn on it. */
export const renameCanvasLinks = (text: string, from: string, to: string, type?: unknown): string => {
  const [source, block] = openBlock(text, from, type);
  if (!block) return text;
  return edit(source, [[...block.name, block.html ? quotedName(to) : escapeMarkdown(to)]]);
};

/** The written link pointed at `to`, in the same form where that form can hold it. */
const relink = (written: string, { label }: Link, to: string, html: boolean): string => {
  if (!html) return label === undefined ? MARKDOWN_SYNTAX.writeLink(to) : labelled(label, to);
  const quote = to.includes('"') ? '"""' : '"';
  const value = `to=${quote}${to}${quote}`;
  if (written.startsWith("<$link"))
    return written.replace(/to=(?:"""(?:(?!"""(?!")).)*"""|"[^"]*"|'[^']*')/, () => value);
  // LINK_RE reads no `[[` inside a link.
  const plain = to.includes("[[") ? `<$link ${value}/>` : WIKITEXT_SYNTAX.writeLink(to, label);
  return label === undefined || plain.startsWith("[[") ? plain : `${plain.slice(0, -2)}>${label}</$link>`;
};

/**
 * Points the links that every canvas drew to a renamed note at its new title. Two links to one note
 * become one: the one with words of its own stays, else the one that already names the new title.
 */
export const renameLinkTargets = (text: string, from: string, to: string, type?: unknown): string => {
  const holds = (block: Block) => block.links.some((link) => link.title === from);
  let source = text;
  // From the last block and link to the first, so that the places of the others stay.
  if (MARKDOWN_TYPES.includes(type)) {
    for (const block of blocksOf(text).reverse()) if (block.html && holds(block)) source = toMarkdown(source, block);
  }
  const edits = blocksOf(source)
    .filter(holds)
    .flatMap((block) => {
      const { html, innerStart } = block;
      const same = block.links.filter((link) => link.title === from || link.title === to);
      const kept = same.find((link) => wordsOf(link)) ?? same.find((link) => link.title === to) ?? same[0];
      return same.flatMap((link): Edit[] => {
        if (link !== kept) return [cutLink(source, link, innerStart, wordsOf(link))];
        if (link.title !== from) return [];
        return [[link.start, link.end, relink(source.slice(link.start, link.end), link, to, html)]];
      });
    });
  return edit(source, edits);
};

/** Preview of a tiddler for a card: its words or its kind, without canvas link blocks. */
export const cardExcerpt = (fields: { type?: unknown; tags?: unknown; text?: unknown }, max = 120): string => {
  const tags = Array.isArray(fields.tags) ? fields.tags : String(fields.tags ?? "").match(/\[\[.*?\]\]|\S+/g);
  if (tags?.some((tag) => tag === CANVAS_TAG || tag === `[[${CANVAS_TAG}]]`)) return "Canvas";
  const plain = notePreview({ type: fields.type, text: String(fields.text ?? "").replace(BLOCK_RE, "") });
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

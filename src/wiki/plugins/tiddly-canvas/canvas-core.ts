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
 */

import { notePreview } from "../lib/snippet";
import { WIKITEXT_SYNTAX } from "../tiddly-board/board-core";

export const CANVAS_TAG = "$:/tags/Canvas" as const;
export const CANVAS_LINKS_CLASS = "tiddly-canvas-links" as const;
/** Holds the title of the canvas open beside the story river; empty when the pane is closed. */
export const CANVAS_OPEN_STATE_TITLE = "$:/state/tiddly-canvas/open" as const;
/** A tiddler title written here pans the open canvas to that card; the pane clears it. */
export const CANVAS_LOCATE_STATE_TITLE = "$:/state/tiddly-canvas/locate" as const;
export const CANVAS_PANE_TITLE = "$:/plugins/tiddly-canvas/ui/Pane" as const;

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

const BLOCK_OPEN = `<div class="${CANVAS_LINKS_CLASS}" data-canvas=`;
/** A renamed title can hold "<div": inside `[[ ]]` it does not end the block. */
const TITLE_TAG = String.raw`(?<=\[\[[^[\]\n]{0,200})<(?=/?div\b(?! class="${CANVAS_LINKS_CLASS}")[^[\]\n]{0,200}\]\])`;
const BLOCK_RE = new RegExp(`${BLOCK_OPEN}("[^"]*"|'[^']*')>((?:[^<]|<(?!/?div\\b)|${TITLE_TAG})*)</div>`, "g");
/**
 * `[[title]]`, `[[label|title]]`, or a `<$link>` with or without a label; a rename writes a title that
 * `[[ ]]` cannot hold as a widget. No part runs past the next opener, so one pass reads any text.
 */
const LINK_RE =
  /\[\[((?:[^[\]|\r\n]|\[(?!\[)|\](?!\]))*)(?:\|((?:[^[\]\r\n]|\[(?!\[)|\](?!\]))*))?\]\]|<\$link to=(?:"""((?:(?!"""(?!")|<\$link)[^\r\n])*)"""|"([^"\r\n]*)"|'([^'\r\n]*)')\s*(?:\/>|>((?:[^<]|<(?!\/?\$link\b))*)<\/\$link>)/g;
/** What would end or split a `[[title]]` link, or stop the block from matching. */
const UNLINKABLE_RE = /\[\[|\]\]|\]$|[|<\r\n]/;
/** Note types whose text can take a link block; in any other (PDF, drawing) it corrupts the file. */
const LINKABLE_TYPES: unknown[] = [undefined, "", "text/vnd.tiddlywiki", "text/x-markdown", "text/markdown"];

export const canHoldLinks = (type: unknown): boolean => LINKABLE_TYPES.includes(type);
export const canLinkTo = (title: string): boolean => !UNLINKABLE_RE.test(title);

/** A link of a block, at its place in the whole text. */
type Link = { title: string; label?: string; start: number; end: number };
type Block = {
  start: number;
  end: number;
  /** Where the `data-canvas` value starts and ends, quotes included. */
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

const readLinks = (inner: string, at: number): Link[] =>
  Array.from(inner.matchAll(LINK_RE), (match) => ({
    title: match[2] ?? match[1] ?? match[3] ?? match[4] ?? match[5],
    label: match[2] === undefined ? match[6] : match[1],
    start: at + match.index,
    end: at + match.index + match[0].length,
  }));

const blocksOf = (text: string): Array<Block & { canvas: string }> =>
  Array.from(text.matchAll(BLOCK_RE), (match) => {
    const nameStart = match.index + BLOCK_OPEN.length;
    const innerStart = nameStart + match[1].length + 1;
    return {
      canvas: match[1].slice(1, -1),
      start: match.index,
      end: match.index + match[0].length,
      name: [nameStart, nameStart + match[1].length],
      innerStart,
      innerEnd: innerStart + match[2].length,
      links: readLinks(match[2], innerStart),
    };
  });

const findBlock = (text: string, canvas: string): Block | undefined =>
  blocksOf(text).find((block) => namesCanvas(block.canvas, canvas));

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

/** Takes one link out of a block. The words of its label stay in its place, else one space goes with it. */
const cutLink = (text: string, link: Link, innerStart: number): Edit => {
  const { start, end } = link;
  const words = wordsOf(link);
  const space = (at: number) => text[at] === " " || text[at] === "\t";
  if (words) return [start, end, words];
  if (space(start - 1)) return [start - 1, end, ""];
  return [start, (start === innerStart || text[start - 1] === "\n") && space(end) ? end + 1 : end, ""];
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

export const addCanvasLink = (text: string, canvas: string, target: string): string => {
  if (!canLinkTo(target)) return text;
  const link = WIKITEXT_SYNTAX.writeLink(target);
  const block = findBlock(text, canvas);
  if (!block) {
    const body = text.trimEnd();
    return `${body}${body ? "\n\n" : ""}${BLOCK_OPEN}${quotedName(canvas)}>${link}</div>`;
  }
  if (block.links.some((other) => other.title === target)) return text;
  const at = block.innerStart + text.slice(block.innerStart, block.innerEnd).trimEnd().length;
  return edit(text, [[at, at, at > block.innerStart ? ` ${link}` : link]]);
};

export const removeCanvasLink = (text: string, canvas: string, target: string): string => {
  const block = findBlock(text, canvas);
  const doomed = block?.links.filter((link) => link.title === target) ?? [];
  if (!block || doomed.length === 0) return text;
  const next = edit(
    text,
    doomed.map((link) => cutLink(text, link, block.innerStart)),
  );
  const innerEnd = block.innerEnd - (text.length - next.length);
  if (next.slice(block.innerStart, innerEnd).trim()) return next;
  return dropBlock(text, block.start, block.end);
};

/** Names the canvas by its new title in the links drawn on it. */
export const renameCanvasLinks = (text: string, from: string, to: string): string => {
  const block = findBlock(text, from);
  return block ? edit(text, [[...block.name, quotedName(to)]]) : text;
};

/** The written link pointed at `to`, in the same form where that form can hold it. */
const relink = (written: string, { label }: Link, to: string): string => {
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
export const renameLinkTargets = (text: string, from: string, to: string): string => {
  const edits = blocksOf(text)
    .filter((block) => block.links.some((link) => link.title === from))
    .flatMap((block) => {
      const same = block.links.filter((link) => link.title === from || link.title === to);
      const kept = same.find(wordsOf) ?? same.find((link) => link.title === to) ?? same[0];
      return same.flatMap((link): Edit[] => {
        if (link !== kept) return [cutLink(text, link, block.innerStart)];
        if (link.title !== from) return [];
        return [[link.start, link.end, relink(text.slice(link.start, link.end), link, to)]];
      });
    });
  return edit(text, edits);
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

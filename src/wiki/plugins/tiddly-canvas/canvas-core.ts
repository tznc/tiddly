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

const BLOCK_RE = new RegExp(
  `<div class="${CANVAS_LINKS_CLASS}" data-canvas=(?:"([^"]*)"|'([^']*)')>((?:[^<]|<(?!/?div\\b))*)</div>`,
  "g",
);
/** A rename writes a title that `[[ ]]` cannot hold as a link widget. */
const LINK_RE = /\[\[(.+?)\]\]|<\$link to=("""|")(.*?)\2\/>/g;
/** What would end or split a `[[title]]` link, or stop the block from matching. */
const UNLINKABLE_RE = /\[\[|\]\]|\]$|[|<\r\n]/;
/** Note types whose text can take a link block; in any other (PDF, drawing) it corrupts the file. */
const LINKABLE_TYPES: unknown[] = [undefined, "", "text/vnd.tiddlywiki", "text/x-markdown", "text/markdown"];

export const canHoldLinks = (type: unknown): boolean => LINKABLE_TYPES.includes(type);
export const canLinkTo = (title: string): boolean => !UNLINKABLE_RE.test(title);

type Block = { start: number; end: number; links: string[] };

/** The canvas title as written in `data-canvas`: it cannot hold both kinds of quote, and the label shows it as is. */
const attributeValue = (canvas: string): string =>
  canvas.includes('"') && canvas.includes("'") ? canvas.replaceAll('"', "”") : canvas;

const findBlock = (text: string, canvas: string): Block | undefined => {
  for (const match of text.matchAll(BLOCK_RE)) {
    if ((match[1] ?? match[2]) !== attributeValue(canvas)) continue;
    const links = Array.from(match[3].matchAll(LINK_RE), (link) => link[1] ?? link[3]);
    return { start: match.index, end: match.index + match[0].length, links };
  }
  return undefined;
};

const renderBlock = (canvas: string, links: string[]): string => {
  const value = attributeValue(canvas);
  const quoted = value.includes('"') ? `'${value}'` : `"${value}"`;
  return `<div class="${CANVAS_LINKS_CLASS}" data-canvas=${quoted}>${links.map((link) => WIKITEXT_SYNTAX.writeLink(link)).join(" ")}</div>`;
};

export const readCanvasLinks = (text: string, canvas: string): string[] => findBlock(text, canvas)?.links ?? [];

export const addCanvasLink = (text: string, canvas: string, target: string): string => {
  if (!canLinkTo(target)) return text;
  const block = findBlock(text, canvas);
  if (!block) {
    const body = text.trimEnd();
    return `${body}${body ? "\n\n" : ""}${renderBlock(canvas, [target])}`;
  }
  if (block.links.includes(target)) return text;
  return text.slice(0, block.start) + renderBlock(canvas, [...block.links, target]) + text.slice(block.end);
};

export const removeCanvasLink = (text: string, canvas: string, target: string): string => {
  const block = findBlock(text, canvas);
  if (!block?.links.includes(target)) return text;
  const links = block.links.filter((link) => link !== target);
  if (links.length > 0) return text.slice(0, block.start) + renderBlock(canvas, links) + text.slice(block.end);
  return (text.slice(0, block.start).trimEnd() + text.slice(block.end)).trimEnd();
};

/** Names the canvas by its new title in the links drawn on it. */
export const renameCanvasLinks = (text: string, from: string, to: string): string => {
  const block = findBlock(text, from);
  return block ? text.slice(0, block.start) + renderBlock(to, block.links) + text.slice(block.end) : text;
};

/** Points the links that every canvas drew to a renamed note at its new title. */
export const renameLinkTargets = (text: string, from: string, to: string): string =>
  text.replace(BLOCK_RE, (block: string, quoted?: string, single?: string) => {
    const canvas = quoted ?? single ?? "";
    const links = readCanvasLinks(block, canvas);
    if (!links.includes(from)) return block;
    return renderBlock(canvas, [...new Set(links.map((link) => (link === from ? to : link)))]);
  });

/** Preview of a tiddler for a card: its words or its kind, without canvas link blocks. */
export const cardExcerpt = (fields: { type?: unknown; text?: unknown }, max = 120): string => {
  const plain = notePreview({ type: fields.type, text: String(fields.text ?? "").replace(BLOCK_RE, "") });
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

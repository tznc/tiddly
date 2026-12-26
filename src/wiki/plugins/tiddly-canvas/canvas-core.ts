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

/** A Markdown link to a note: `<#A b>` as it is written here, or `#A%20b` as the rich editor saves it. */
const MARKDOWN_LINK = String.raw`\[(?:\\.|[^\]\\\n])*\]\((?:<#(?:\\.|[^>\\\n])*>|#(?:\\.|[^()\\\s])*)\)`;
const TARGET_RE = /\]\((?:<#((?:\\.|[^>\\\n])*)>|#((?:\\.|[^()\\\s])*))\)/g;
/** The HTML block of a wikitext note, or the paragraph of a Markdown note. */
const BLOCK_RE = new RegExp(
  [
    `<div class="${CANVAS_LINKS_CLASS}" data-canvas=(?:"([^"]*)"|'([^']*)')>((?:[^<]|<(?!/?div\\b))*)</div>`,
    String.raw`^Canvas links \((.*)\): (${MARKDOWN_LINK}(?: ${MARKDOWN_LINK})*)[ \t]*(?=\r?$)`,
  ].join("|"),
  "gm",
);
/** A rename writes a title that `[[ ]]` cannot hold as a link widget. */
const LINK_RE = /\[\[(.+?)\]\]|<\$link to=("""|")(.*?)\2\/>/g;
/** What would end or split a `[[title]]` link, or stop the block from matching. */
const UNLINKABLE_RE = /\[\[|\]\]|\]$|[|<\r\n]/;
/** Note types whose text can take a link block; in any other (PDF, drawing) it corrupts the file. */
const MARKDOWN_TYPES: unknown[] = ["text/x-markdown", "text/markdown"];
const LINKABLE_TYPES: unknown[] = [undefined, "", "text/vnd.tiddlywiki", ...MARKDOWN_TYPES];

export const canHoldLinks = (type: unknown): boolean => LINKABLE_TYPES.includes(type);
/** A Markdown link holds every title on one line. */
export const canLinkTo = (title: string, type?: unknown): boolean =>
  MARKDOWN_TYPES.includes(type) ? !/[\r\n]/.test(title) : !UNLINKABLE_RE.test(title);

type Block = { start: number; end: number; links: string[] };

/** The canvas title as written in `data-canvas`: it cannot hold both kinds of quote, and the label shows it as is. */
const attributeValue = (canvas: string): string =>
  canvas.includes('"') && canvas.includes("'") ? canvas.replaceAll('"', "”") : canvas;

/** The canvas and the targets of a BLOCK_RE match. */
const readBlock = ([, double, single, html, name, markdown]: string[]) => {
  if (name === undefined) {
    return { canvas: double ?? single, links: Array.from(html.matchAll(LINK_RE), (link) => link[1] ?? link[3]) };
  }
  // The rich editor writes "<" and ">" as entities.
  const canvas = unescapeMarkdown(name.replace(/&(lt|gt);/g, (_, entity) => (entity === "lt" ? "\\<" : "\\>")));
  const links = Array.from(markdown.matchAll(TARGET_RE), (link) => decodeTitle(unescapeMarkdown(link[1] ?? link[2])));
  return { canvas, links };
};

const findBlock = (text: string, canvas: string): Block | undefined => {
  for (const match of text.matchAll(BLOCK_RE)) {
    const block = readBlock(match);
    if (attributeValue(block.canvas) !== attributeValue(canvas)) continue;
    return { start: match.index, end: match.index + match[0].length, links: block.links };
  }
  return undefined;
};

const renderBlock = (canvas: string, links: string[], type: unknown): string => {
  if (MARKDOWN_TYPES.includes(type)) {
    const written = links.map((link) => MARKDOWN_SYNTAX.writeLink(link)).join(" ");
    return `Canvas links (${escapeMarkdown(canvas)}): ${written}`;
  }
  const value = attributeValue(canvas);
  const quoted = value.includes('"') ? `'${value}'` : `"${value}"`;
  return `<div class="${CANVAS_LINKS_CLASS}" data-canvas=${quoted}>${links.map((link) => WIKITEXT_SYNTAX.writeLink(link)).join(" ")}</div>`;
};

export const readCanvasLinks = (text: string, canvas: string): string[] => findBlock(text, canvas)?.links ?? [];

export const addCanvasLink = (text: string, canvas: string, target: string, type?: unknown): string => {
  if (!canLinkTo(target, type)) return text;
  const block = findBlock(text, canvas);
  if (!block) {
    const body = text.trimEnd();
    return `${body}${body ? "\n\n" : ""}${renderBlock(canvas, [target], type)}`;
  }
  if (block.links.includes(target)) return text;
  return text.slice(0, block.start) + renderBlock(canvas, [...block.links, target], type) + text.slice(block.end);
};

export const removeCanvasLink = (text: string, canvas: string, target: string, type?: unknown): string => {
  const block = findBlock(text, canvas);
  if (!block?.links.includes(target)) return text;
  const links = block.links.filter((link) => link !== target);
  if (links.length > 0) return text.slice(0, block.start) + renderBlock(canvas, links, type) + text.slice(block.end);
  return (text.slice(0, block.start).trimEnd() + text.slice(block.end)).trimEnd();
};

/** Names the canvas by its new title in the links drawn on it. */
export const renameCanvasLinks = (text: string, from: string, to: string, type?: unknown): string => {
  const block = findBlock(text, from);
  return block ? text.slice(0, block.start) + renderBlock(to, block.links, type) + text.slice(block.end) : text;
};

/** Points the links that every canvas drew to a renamed note at its new title. */
export const renameLinkTargets = (text: string, from: string, to: string, type?: unknown): string =>
  text.replace(BLOCK_RE, (...match: string[]) => {
    const { canvas, links } = readBlock(match);
    if (!links.includes(from)) return match[0];
    return renderBlock(canvas, [...new Set(links.map((link) => (link === from ? to : link)))], type);
  });

/** Preview of a tiddler for a card: its words or its kind, without canvas link blocks. */
export const cardExcerpt = (fields: { type?: unknown; text?: unknown }, max = 120): string => {
  const plain = notePreview({ type: fields.type, text: String(fields.text ?? "").replace(BLOCK_RE, "") });
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

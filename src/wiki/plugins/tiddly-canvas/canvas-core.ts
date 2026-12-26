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
const MARKDOWN_LINK = String.raw`\[((?:\\.|\[\[[^\]\n]*\]\]|[^\]\\\n])*)\]\((?:<#((?:\\.|[^>\\\n])*)>|#((?:\\.|[^()\\\s])*))\)`;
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
const MARKDOWN_TYPES: unknown[] = ["text/x-markdown", "text/markdown"];
/** Note types whose text can take a link block; in any other (PDF, drawing) it corrupts the file. */
const LINKABLE_TYPES: unknown[] = [undefined, "", "text/vnd.tiddlywiki", ...MARKDOWN_TYPES];

export const canHoldLinks = (type: unknown): boolean => LINKABLE_TYPES.includes(type);
/** A Markdown link holds every title on one line. */
export const canLinkTo = (title: string, type?: unknown): boolean =>
  MARKDOWN_TYPES.includes(type) ? !/[\r\n]/.test(title) : !UNLINKABLE_RE.test(title);

/** `label` is the Markdown source of a label that says something else than the title. */
type Link = { title: string; label?: string };
type Block = { start: number; end: number; html: boolean; links: Link[] };

/** The canvas title as written in `data-canvas`: it cannot hold both kinds of quote, and the label shows it as is. */
const attributeValue = (canvas: string): string =>
  canvas.includes('"') && canvas.includes("'") ? canvas.replaceAll('"', "”") : canvas;

/** The text of Markdown source. The rich editor writes "<" and ">" as entities. */
const readMarkdown = (source: string): string =>
  unescapeMarkdown(
    source.replace(/(\\.)|&(lt|gt);/g, (_, escaped, entity) => escaped ?? (entity === "lt" ? "\\<" : "\\>")),
  );

/** The rich editor joins spaces, so names are compared with single ones. */
const spaces = (text: string): string => text.replace(/\s+/g, " ");

/** The canvas and the links of a BLOCK_RE match. */
const readBlock = ([, double, single, html, name, markdown]: string[]): { canvas: string; links: Link[] } => {
  if (name === undefined) {
    const links = Array.from(html.matchAll(LINK_RE), (link) => ({ title: link[1] ?? link[3] }));
    return { canvas: double ?? single, links };
  }
  const links = Array.from(markdown.matchAll(new RegExp(MARKDOWN_LINK, "g")), ([, label, angled, bare]) => {
    const title = decodeTitle(unescapeMarkdown(angled ?? bare));
    return spaces(readMarkdown(label)) === spaces(title) ? { title } : { title, label };
  });
  return { canvas: readMarkdown(name), links };
};

const findBlock = (text: string, canvas: string): Block | undefined => {
  for (const match of text.matchAll(BLOCK_RE)) {
    const block = readBlock(match);
    const written = (name: string) => (match[3] === undefined ? spaces(attributeValue(name)) : attributeValue(name));
    if (written(block.canvas) !== written(canvas)) continue;
    const end = match.index + match[0].length;
    return { start: match.index, end, html: match[3] !== undefined, links: block.links };
  }
  return undefined;
};

/** The words of a label that are not the title, for a link that leaves the block. */
const wordsOf = ({ title, label = "" }: Link): string => {
  const prefix = `${escapeMarkdown(title)} `;
  return (label.startsWith(prefix) ? label.slice(prefix.length) : label).trim();
};

/** The block with these links, and after it the words of the links that left it. */
const renderBlock = (canvas: string, links: Link[], type: unknown, dropped: Link[] = []): string => {
  if (MARKDOWN_TYPES.includes(type)) {
    const written = links.map(({ title, label }) => {
      const link = MARKDOWN_SYNTAX.writeLink(title);
      return label === undefined ? link : `[${label}]${link.slice(link.indexOf("](<#") + 1)}`;
    });
    const block = written.length > 0 ? `Canvas links (${escapeMarkdown(canvas)}): ${written.join(" ")}` : "";
    return [block, ...dropped.map(wordsOf)].filter(Boolean).join("\n\n");
  }
  if (links.length === 0) return "";
  const value = attributeValue(canvas);
  const quoted = value.includes('"') ? `'${value}'` : `"${value}"`;
  return `<div class="${CANVAS_LINKS_CLASS}" data-canvas=${quoted}>${links.map(({ title }) => WIKITEXT_SYNTAX.writeLink(title)).join(" ")}</div>`;
};

/** The text with `rendered` in place of the block. A Markdown paragraph cannot share its lines, as HTML can. */
const replaceBlock = (text: string, { start, end, html }: Block, rendered: string, type: unknown): string => {
  const before = text.slice(0, start);
  const after = text.slice(end);
  if (!rendered) return (before.trimEnd() + after).trimEnd();
  if (!html || !MARKDOWN_TYPES.includes(type)) return before + rendered + after;
  return [before.trimEnd(), rendered, after.replace(/^\s*\n|^[ \t]+/, "")].filter(Boolean).join("\n\n");
};

export const readCanvasLinks = (text: string, canvas: string): string[] =>
  findBlock(text, canvas)?.links.map((link) => link.title) ?? [];

export const addCanvasLink = (text: string, canvas: string, target: string, type?: unknown): string => {
  if (!canLinkTo(target, type)) return text;
  const block = findBlock(text, canvas);
  if (!block) {
    const body = text.trimEnd();
    return `${body}${body ? "\n\n" : ""}${renderBlock(canvas, [{ title: target }], type)}`;
  }
  if (block.links.some((link) => link.title === target)) return text;
  return replaceBlock(text, block, renderBlock(canvas, [...block.links, { title: target }], type), type);
};

export const removeCanvasLink = (text: string, canvas: string, target: string, type?: unknown): string => {
  const block = findBlock(text, canvas);
  const dropped = block?.links.filter((link) => link.title === target) ?? [];
  if (!block || dropped.length === 0) return text;
  const links = block.links.filter((link) => link.title !== target);
  return replaceBlock(text, block, renderBlock(canvas, links, type, dropped), type);
};

/** Names the canvas by its new title in the links drawn on it. */
export const renameCanvasLinks = (text: string, from: string, to: string, type?: unknown): string => {
  const block = findBlock(text, from);
  return block ? replaceBlock(text, block, renderBlock(to, block.links, type), type) : text;
};

/** Points the links that every canvas drew to a renamed note at its new title. */
export const renameLinkTargets = (text: string, from: string, to: string, type?: unknown): string => {
  let next = text;
  // From the last block to the first, so that the places of the others stay.
  for (const match of [...text.matchAll(BLOCK_RE)].reverse()) {
    const { canvas, links } = readBlock(match);
    if (!links.some((link) => link.title === from)) continue;
    const renamed = links.map((link) => (link.title === from ? { ...link, title: to } : link));
    // Two links to one note become one.
    const kept = renamed.filter((link, i) => renamed.findIndex((other) => other.title === link.title) === i);
    const rendered = renderBlock(
      canvas,
      kept,
      type,
      renamed.filter((link) => !kept.includes(link)),
    );
    const end = match.index + match[0].length;
    next = replaceBlock(next, { start: match.index, end, html: match[3] !== undefined, links }, rendered, type);
  }
  return next;
};

/** Preview of a tiddler for a card: its words or its kind, without canvas link blocks. */
export const cardExcerpt = (fields: { type?: unknown; text?: unknown }, max = 120): string => {
  const plain = notePreview({ type: fields.type, text: String(fields.text ?? "").replace(BLOCK_RE, "") });
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}…`;
};

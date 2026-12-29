/**
 * Converts an Obsidian `.canvas` file (JSON Canvas 1.0, https://jsoncanvas.org) into
 * tiddly-canvas tiddlers. Pure: the caller writes the result.
 *
 * - file nodes place the note named by the file (`Notes/Idea.md` → `Idea`).
 * - text nodes become new markdown tiddlers titled by the words of their first line.
 * - link nodes become tiddlers titled by their URL.
 * - edges become canvas links in the source tiddler's text; an edge is skipped when the source
 *   cannot hold one (PDF, drawing) or the target's title cannot be written as a link.
 * - nodes titled `$:/…` are skipped: they could replace parts of the app.
 * - groups are skipped: tiddly-canvas has no frames yet.
 */

import { toPlainSnippet } from "../lib/snippet";
import {
  addCanvasLink,
  CANVAS_TAG,
  canHoldLinks,
  canLinkTo,
  type Layout,
  placeNode,
  serializeLayout,
} from "./canvas-core";

export type ImportedTiddler = { title: string; text: string; type?: string; tags?: string };

export type JsonCanvasImport = {
  canvas: ImportedTiddler & { tags: string; type: string };
  tiddlers: ImportedTiddler[];
  skipped: { nodes: number; groups: number; edges: number };
};

/** Reads a tiddler from the wiki on disk; `undefined` when it, or the field, does not exist. */
export type WikiReader = {
  getText: (title: string) => Promise<string | undefined>;
  getType: (title: string) => Promise<string | undefined>;
};

type RawNode = {
  id?: unknown;
  type?: unknown;
  x?: unknown;
  y?: unknown;
  file?: unknown;
  text?: unknown;
  url?: unknown;
};
type RawEdge = { fromNode?: unknown; toNode?: unknown };

const NOT_JSON_CANVAS = "Not a JSON Canvas file.";

// A line break adds header lines to the `.tid` file. The note editor trims a title, so an untrimmed one
// would open as another tiddler: check a title only after this.
export const importTitle = (raw: string): string =>
  raw
    .trim()
    .split(/[\r\n]/, 1)[0]
    .trim();

const noteTitleFromFile = (file: string): string => {
  const name = importTitle(file.split("/").pop() ?? file);
  return name.toLowerCase().endsWith(".md") ? name.slice(0, -3) : name;
};

// How far into a text card to look for a title. Room for a long link; `toPlainSnippet` is slow on much more.
const TITLE_SEARCH_LENGTH = 4_000;

// The words of the first line that has any, without its Markdown marks: the title is also a file name.
const firstLineTitle = (text: string): string => {
  // `%%` starts and ends an Obsidian comment, which can span lines. In a code span it is only text.
  const visible = text.replace(/`[^`\r\n]+`|%%[\s\S]*?%%/g, (match) => (match.startsWith("%") ? "" : match));
  for (const line of visible.slice(0, TITLE_SEARCH_LENGTH).split(/[\r\n]/)) {
    // Code spans are literal: keep them away from the mark rules.
    const code: string[] = [];
    const words = toPlainSnippet(
      line
        .replace(/`([^`]+)`/g, (_match, span: string) => `\uE000${code.push(span) - 1}\uE001`)
        // Obsidian syntax: quote, callout and task marks, image sizes, `[[Note|shown text]]` and `==highlight==`.
        .replace(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+\[[ xX]\](?!\S)|\[![\w-]+\][+-]?)?/, "")
        .replace(/(!\[\[?[^[\]|]*)\|\d+(?:x\d+)?(?=\]\]|\]\()/g, "$1")
        .replace(/!?\[\[(?:[^[\]|]*\|)?([^[\]|]+)\]\]/g, "$1")
        .replace(/(?<![\w=])==(?=\S)(.*?\S)==(?![\w=])/g, "$1")
        // A `<…>` link destination would be read as an HTML tag.
        .replace(/\]\(<[^<>]*>/g, "]("),
    ).replace(/\uE000(\d+)\uE001/g, (_match, index) => code[Number(index)]);
    // A line of nothing but marks, such as `**`, is no title. Cut by characters, so an emoji stays whole.
    if (/[\p{L}\p{N}\p{S}]/u.test(words)) return [...words].slice(0, 60).join("");
  }
  return "Untitled";
};

export const importJsonCanvas = async (
  source: string,
  canvasTitle: string,
  wiki: WikiReader,
): Promise<JsonCanvasImport> => {
  let data: { nodes?: unknown; edges?: unknown };
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error(NOT_JSON_CANVAS);
  }
  if (!data || !Array.isArray(data.nodes)) throw new Error(NOT_JSON_CANVAS);
  const nodes = data.nodes as RawNode[];
  const edges = (Array.isArray(data.edges) ? data.edges : []) as RawEdge[];

  const out = new Map<string, ImportedTiddler>();
  const titleById = new Map<string, string>();
  // A file card can name a note the wiki does not have yet: a text card must not take that name.
  const fileTitles = new Set(
    nodes.flatMap((n) =>
      n.type === "file" && typeof n.file === "string" ? [importTitle(noteTitleFromFile(n.file))] : [],
    ),
  );
  const taken = async (title: string) =>
    title === canvasTitle || fileTitles.has(title) || out.has(title) || (await wiki.getText(title)) !== undefined;
  const freshTitle = async (base: string) => {
    let title = base;
    for (let n = 2; await taken(title); n++) title = `${base} (${n})`;
    return title;
  };

  let layout: Layout = {};
  let groups = 0;
  let skippedNodes = 0;
  for (const node of nodes) {
    let title: string | undefined;
    if (node.type === "file" && typeof node.file === "string") {
      title = noteTitleFromFile(node.file);
    } else if (node.type === "text" && typeof node.text === "string") {
      title = firstLineTitle(node.text);
    } else if (node.type === "link" && typeof node.url === "string") {
      title = node.url;
    } else if (node.type === "group") {
      groups++;
    }
    title = title && importTitle(title);
    if (!title) continue;
    if (title.startsWith("$:/")) {
      skippedNodes++;
      continue;
    }
    if (node.type === "text") {
      const text = node.text as string;
      title = await freshTitle(title);
      out.set(title, { title, type: "text/x-markdown", text });
    } else {
      const url = title;
      // A card never takes the canvas title: editing it would overwrite the card positions.
      if (title === canvasTitle) title = await freshTitle(title);
      if (node.type === "link" && !(await taken(title))) out.set(title, { title, text: url });
    }
    if (typeof node.id === "string") titleById.set(node.id, title);
    layout = placeNode(layout, title, { x: Number(node.x) || 0, y: Number(node.y) || 0 });
  }

  let skippedEdges = 0;
  for (const edge of edges) {
    const from = titleById.get(String(edge.fromNode));
    const to = titleById.get(String(edge.toNode));
    const fromText = from === undefined ? undefined : (out.get(from)?.text ?? (await wiki.getText(from)));
    const type = from === undefined || out.has(from) ? out.get(from ?? "")?.type : await wiki.getType(from);
    if (
      from === undefined ||
      to === undefined ||
      fromText === undefined ||
      !canLinkTo(to, type) ||
      !canHoldLinks(type)
    ) {
      skippedEdges++;
      continue;
    }
    // The type stays with the note, for the next edge that starts there.
    const existing = out.get(from) ?? { title: from, text: fromText, ...(type ? { type } : {}) };
    out.set(from, { ...existing, text: addCanvasLink(fromText, canvasTitle, to, type) });
  }

  return {
    canvas: { title: canvasTitle, tags: CANVAS_TAG, type: "application/json", text: serializeLayout(layout) },
    tiddlers: [...out.values()],
    skipped: { nodes: skippedNodes, groups, edges: skippedEdges },
  };
};

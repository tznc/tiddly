/**
 * Converts an Obsidian `.canvas` file (JSON Canvas 1.0, https://jsoncanvas.org) into
 * tiddly-canvas tiddlers. Pure: the caller writes the result.
 *
 * - file nodes place the note named by the file (`Notes/Idea.md` → `Idea`).
 * - text nodes become new markdown tiddlers titled by their first line.
 * - link nodes become tiddlers titled by their URL.
 * - edges become canvas links in the source tiddler's text.
 * - nodes titled `$:/…` or with a line break are skipped: they could replace parts of the app.
 * - groups are skipped: tiddly-canvas has no frames yet.
 */

import { addCanvasLink, CANVAS_TAG, type Layout, placeNode, serializeLayout } from "./canvas-core";

export type ImportedTiddler = { title: string; text: string; type?: string; tags?: string };

export type JsonCanvasImport = {
  canvas: ImportedTiddler & { tags: string; type: string };
  tiddlers: ImportedTiddler[];
  skipped: { nodes: number; groups: number; edges: number };
};

/** Reads a tiddler's text from the wiki on disk; `undefined` when it does not exist. */
export type WikiReader = { getText: (title: string) => Promise<string | undefined> };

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

const noteTitleFromFile = (file: string): string => {
  const name = file.split("/").pop() ?? file;
  return name.toLowerCase().endsWith(".md") ? name.slice(0, -3) : name;
};

// A `$:/` title overrides the app's own tiddlers; a line break adds header lines to the `.tid` file.
const isUnsafeTitle = (title: string): boolean => title.startsWith("$:/") || /[\r\n]/.test(title);

const firstLineTitle = (text: string): string =>
  (text.split("\n").find((line) => line.trim()) ?? "Untitled")
    .replace(/^#+\s*/, "")
    .trim()
    .slice(0, 60) || "Untitled";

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
  const taken = async (title: string) =>
    title === canvasTitle || out.has(title) || (await wiki.getText(title)) !== undefined;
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
    if (!title) continue;
    if (isUnsafeTitle(title)) {
      skippedNodes++;
      continue;
    }
    if (node.type === "text") {
      const text = node.text as string;
      title = await freshTitle(title);
      out.set(title, { title, type: "text/x-markdown", text });
    } else if (node.type === "link") {
      if (title === canvasTitle) title = await freshTitle(title);
      if (!(await taken(title))) out.set(title, { title, text: node.url as string });
    }
    if (typeof node.id === "string") titleById.set(node.id, title);
    layout = placeNode(layout, title, { x: Number(node.x) || 0, y: Number(node.y) || 0 });
  }

  let skippedEdges = 0;
  for (const edge of edges) {
    const from = titleById.get(String(edge.fromNode));
    const to = titleById.get(String(edge.toNode));
    const fromText = from === undefined ? undefined : (out.get(from)?.text ?? (await wiki.getText(from)));
    if (from === undefined || to === undefined || fromText === undefined) {
      skippedEdges++;
      continue;
    }
    const existing = out.get(from) ?? { title: from, text: fromText };
    out.set(from, { ...existing, text: addCanvasLink(fromText, canvasTitle, to) });
  }

  return {
    canvas: { title: canvasTitle, tags: CANVAS_TAG, type: "application/json", text: serializeLayout(layout) },
    tiddlers: [...out.values()],
    skipped: { nodes: skippedNodes, groups, edges: skippedEdges },
  };
};

import { parseTwList } from "../shared-tags";

/** The attributes of one `<$tile/>`. It has one of `show`, `list`, `note` and `links`. */
export interface Tile {
  /** Title of a tiddler to show, normally one tagged `$:/tags/HomeWidget`. */
  show?: string;
  /** Filter whose notes to list. */
  list?: string;
  /** Title of a note to show in full. */
  note?: string;
  /** Note titles and web addresses, as a TiddlyWiki list. */
  links?: string;
  title?: string;
  size?: string;
  /** Height in pixels. Without it, a tile is as high as its content. */
  height?: string;
  /** The tile as someone wrote it, with the place of each attribute. It is saved like this, whatever it holds. */
  written?: { text: string; start: number; places: Record<string, [start: number, end: number]> };
}

export interface ParseNode {
  type: string;
  attributes?: Record<string, { type: string; value?: unknown; start?: number; end?: number }>;
  children?: ParseNode[];
  start?: number;
  end?: number;
  openTagEnd?: number;
  closeTagStart?: number;
}

const tileNodes = (nodes: ParseNode[] = []): ParseNode[] =>
  nodes.flatMap((node) => (node.type === "tile" ? [node] : tileNodes(node.children)));

/** `source` is the text that `nodes` were parsed from. */
export const readTiles = (nodes: ParseNode[] = [], source = ""): Tile[] =>
  tileNodes(nodes).map(({ attributes = {}, start = 0, end = 0 }) => {
    const strings = Object.entries(attributes).filter(([, attribute]) => attribute.type === "string");
    const tile: Tile = Object.fromEntries(strings.map(([name, attribute]) => [name, String(attribute.value)]));
    if (!source) return tile;
    const places = Object.entries(attributes).map(([name, attribute]) => [
      name,
      [(attribute.start ?? 0) - start, (attribute.end ?? 0) - start],
    ]);
    return { ...tile, written: { text: source.slice(start, end), start, places: Object.fromEntries(places) } };
  });

const quoted = (value: string): string => {
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  // Wikitext cannot write both kinds of quote together with three in a row.
  return `"""${value.replace(/"{3,}/g, '""')}${value.endsWith('"') ? " " : ""}"""`;
};

const tileText = ({ written, ...tile }: Tile): string => {
  if (written) return written.text;
  const attributes = Object.entries(tile).map(([name, value]) => ` ${name}=${quoted(value)}`);
  return `<$tile${attributes.join("")}/>`;
};

/** Changes one attribute. An empty value removes it, for the normal size or the tile's own name. */
export const changeTile = (
  { written, ...tile }: Tile,
  name: "size" | "height" | "title" | "note" | "show" | "links",
  value: string,
): Tile => {
  const next: Tile = { ...tile, [name]: value };
  if (!value) delete next[name];
  if (!written) return next;
  const [start, end] = written.places[name] ?? ["<$tile".length, "<$tile".length];
  const attribute = value && ` ${name}=${quoted(value)}`;
  const text = written.text.slice(0, start) + attribute + written.text.slice(end);
  const moved = attribute.length - (end - start);
  const places = { ...written.places };
  for (const [other, [from, to]] of Object.entries(places)) {
    if (from >= end) places[other] = [from + moved, to + moved];
  }
  delete places[name];
  if (value) places[name] = [start, start + attribute.length];
  return { ...next, written: { text, start: written.start, places } };
};

export const HEIGHT_STEP = 20;

/** The height that a tile gets for this one, in whole steps and never too low to show its name. */
export const tileHeight = (pixels: number): number => Math.max(100, Math.round(pixels / HEIGHT_STEP) * HEIGHT_STEP);

/** The sizes that look different in a grid with this many columns, and the tile's own size. */
export const sizeChoices = (columns: number, size: string): string[] => {
  if (columns < 2) return [];
  if (columns > 2) return ["", "wide", "full"];
  return ["", size === "full" ? "full" : "wide"];
};

/** The text of a dashboard with these tiles. */
export const dashboardText = (tiles: Tile[], widget = "$tiddly-dashboard"): string =>
  [`<${widget}>`, ...tiles.map(tileText), `</${widget}>`].join("\n");

export const findDashboard = (nodes: ParseNode[] = []): ParseNode | undefined => {
  for (const node of nodes) {
    const found = /^tiddly-(dashboard|home-grid)$/.test(node.type) ? node : findDashboard(node.children);
    if (found) return found;
  }
};

/**
 * Puts `tiles` in the places of the tiles in `text`, and new ones after them. All other text stays,
 * and so do tiles for which `isKept` is true.
 */
export const replaceTiles = (
  text: string,
  tree: ParseNode[],
  tiles: Tile[],
  widget: string,
  isKept: (tile: Tile) => boolean,
): string => {
  const node = findDashboard(tree);
  if (!node) return [text.trimEnd(), dashboardText(tiles, widget)].filter(Boolean).join("\n\n");
  const { start = 0, end = 0, openTagEnd = end, closeTagStart = end } = node;
  const open = text.slice(start, openTagEnd).replace(/^<[^\s/>]+/, `<${widget}`);
  const left = new Set(tiles.map((tile) => tile.written?.start));
  const next = tiles.map(tileText);
  let inner = "";
  let at = openTagEnd;
  for (const tile of readTiles(node.children, text)) {
    const { written } = tile;
    if (!written) continue;
    const before = text.slice(at, written.start);
    at = written.start + written.text.length;
    if (isKept(tile)) inner += before + written.text;
    else inner += left.has(written.start) ? before + next.shift() : before.trimEnd();
  }
  inner += text.slice(at, closeTagStart).trimEnd();
  const lines = [open.replace(/\s*\/>$/, ">") + inner, ...next, `</${widget}>`];
  return text.slice(0, start) + lines.join("\n") + text.slice(end);
};

export const moveItem = <T>(items: T[], from: number, to: number): T[] => {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/**
 * The tiles on Home: the ones it lists, then every other registered tile, so a new plugin's tile
 * appears without a change to Home. Hidden tiles are left out of both.
 */
export const homeTiles = (listed: Tile[], registered: Array<{ title: string; hidden: boolean }>): Tile[] => {
  const hidden = new Set(registered.filter((tile) => tile.hidden).map((tile) => tile.title));
  const shown = new Set(listed.map((tile) => tile.show));
  return [
    ...listed.filter((tile) => !tile.show || !hidden.has(tile.show)),
    ...registered.filter((tile) => !tile.hidden && !shown.has(tile.title)).map((tile) => ({ show: tile.title })),
  ];
};

export type TileLink = { label: string; href: string } | { label: string; title: string };

export const parseLinks = (value: string): TileLink[] =>
  parseTwList(value).map((entry) =>
    /^(https?:\/\/|mailto:)/i.test(entry)
      ? { label: entry.replace(/^(https?:\/\/|mailto:)/i, "").replace(/\/$/, ""), href: entry }
      : { label: entry, title: entry },
  );

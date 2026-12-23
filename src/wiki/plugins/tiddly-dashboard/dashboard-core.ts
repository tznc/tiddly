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
  /** Attributes that are not plain text, as written. The app does not use them, and keeps them on save. */
  rest?: string;
}

export interface ParseNode {
  type: string;
  attributes?: Record<string, { type: string; value?: unknown; start?: number; end?: number }>;
  children?: ParseNode[];
  start?: number;
  end?: number;
}

/** `source` is the text that `nodes` were parsed from. */
export const readTiles = (nodes: ParseNode[] = [], source = ""): Tile[] =>
  nodes.flatMap((node) => {
    if (node.type !== "tile") return readTiles(node.children, source);
    const attributes = Object.entries(node.attributes ?? {});
    const strings = attributes.filter(([, attribute]) => attribute.type === "string");
    const rest = attributes
      .filter(([, attribute]) => attribute.type !== "string")
      .map(([, attribute]) => source.slice(attribute.start, attribute.end).trim())
      .join(" ");
    const tile: Tile = Object.fromEntries(strings.map(([name, attribute]) => [name, String(attribute.value)]));
    return [rest ? { ...tile, rest } : tile];
  });

const quoted = (value: string): string => {
  if (!value.includes('"')) return `"${value}"`;
  if (!value.includes("'")) return `'${value}'`;
  return `"""${value}${value.endsWith('"') ? " " : ""}"""`;
};

/** The text of a dashboard with these tiles. */
export const dashboardText = (tiles: Tile[], widget = "$tiddly-dashboard"): string => {
  const lines = tiles.map(({ rest, ...tile }) => {
    const attributes = Object.entries(tile).map(([name, value]) => ` ${name}=${quoted(value)}`);
    return `<$tile${attributes.join("")}${rest ? ` ${rest}` : ""}/>`;
  });
  return [`<${widget}>`, ...lines, `</${widget}>`].join("\n");
};

const findDashboard = (nodes: ParseNode[] = []): ParseNode | undefined => {
  for (const node of nodes) {
    const found = /^tiddly-(dashboard|home-grid)$/.test(node.type) ? node : findDashboard(node.children);
    if (found) return found;
  }
};

/** Puts `replacement` in place of the dashboard widget in `text`, or after the text if it has none. */
export const replaceDashboard = (text: string, tree: ParseNode[], replacement: string): string => {
  const node = findDashboard(tree);
  if (!node) return [text.trimEnd(), replacement].filter(Boolean).join("\n\n");
  return text.slice(0, node.start) + replacement + text.slice(node.end);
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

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
}

interface ParseNode {
  type: string;
  attributes?: Record<string, { type: string; value?: unknown }>;
  children?: ParseNode[];
}

export const readTiles = (nodes: ParseNode[] = []): Tile[] =>
  nodes.flatMap((node) => {
    if (node.type !== "tile") return readTiles(node.children);
    const strings = Object.entries(node.attributes ?? {}).filter(([, attribute]) => attribute.type === "string");
    return [Object.fromEntries(strings.map(([name, attribute]) => [name, String(attribute.value)]))];
  });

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

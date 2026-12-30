/** Canvas reads and writes against the live `$tw.wiki`. */

import { parseStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import {
  CANVAS_OPEN_STATE_TITLE,
  CANVAS_TAG,
  type Layout,
  readCanvasLinks,
  renameCanvasLinks,
  renameLinkTargets,
  renameNode,
  rewriteLayout,
} from "./canvas-core";

declare const $tw: {
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddlersWithTag(tag: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    tiddlerExists(title: string): boolean;
    addTiddler(tiddler: unknown): void;
    getModificationFields?(): Record<string, unknown>;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

const draftOf = (title: string): unknown => $tw.wiki.getTiddler(title)?.fields["draft.of"];

/** A note and its open drafts. A write must reach them all, or saving a draft would undo it. */
const withDrafts = (title: string): string[] => [
  title,
  ...$tw.wiki.filterTiddlers("[has[draft.of]]").filter((draft) => draftOf(draft) === title),
];

export const listCanvases = (): string[] =>
  $tw.wiki
    .getTiddlersWithTag(CANVAS_TAG)
    .filter((title) => !draftOf(title))
    .sort((a, b) => a.localeCompare(b));

export const readOpenCanvas = (): string => $tw.wiki.getTiddlerText(CANVAS_OPEN_STATE_TITLE, "").trim();

export const writeState = (stateTitle: string, text: string): void => {
  const prev = $tw.wiki.getTiddler(stateTitle);
  $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: stateTitle, text }));
};

export const openCanvas = (title: string): void => writeState(CANVAS_OPEN_STATE_TITLE, title);

const notes = (wiki: Pick<typeof $tw.wiki, "filterTiddlers"> = $tw.wiki): string[] =>
  wiki.filterTiddlers("[all[tiddlers]!is[system]]");

/** Says whether a new canvas would take over the name, or the links, of one that was deleted. */
export const canvasNameTaken = (
  wiki: Pick<typeof $tw.wiki, "filterTiddlers" | "getTiddlerText" | "tiddlerExists"> = $tw.wiki,
): ((name: string) => boolean) => {
  const { items } = parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, ""));
  const trashed = new Set(Object.values(items).map((item) => item.fields.title));
  const texts = notes(wiki).map((note) => wiki.getTiddlerText(note, ""));
  return (name) =>
    wiki.tiddlerExists(name) || trashed.has(name) || texts.some((text) => readCanvasLinks(text, name).length > 0);
};

export const createCanvas = (): string => {
  const taken = canvasNameTaken();
  let title = "Untitled";
  for (let n = 2; taken(title); n++) title = `Untitled ${n}`;
  $tw.wiki.addTiddler(new $tw.Tiddler({ title, tags: CANVAS_TAG, type: "application/json", text: "{}" }));
  return title;
};

/** Rewrites a canvas's layout and its drafts', keeping their other fields. Leaves one it cannot read as it is. */
export const updateLayout = (canvas: string, change: (layout: Layout) => Layout): void => {
  for (const each of withDrafts(canvas)) {
    const prev = $tw.wiki.getTiddler(each);
    const text = rewriteLayout($tw.wiki.getTiddlerText(each, "{}"), change);
    if (text !== null) $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: each, text }));
  }
};

/**
 * Rewrites a tiddler's text, keeping its other fields and stamping it as modified, and gives its open
 * drafts the same change. Never creates a tiddler.
 */
export const updateText = (title: string, change: (text: string, type: unknown) => string): void => {
  if (!$tw.wiki.tiddlerExists(title)) return;
  for (const each of withDrafts(title)) {
    const prev = $tw.wiki.getTiddler(each);
    const text = change($tw.wiki.getTiddlerText(each, ""), prev?.fields.type);
    $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: each, text }, $tw.wiki.getModificationFields?.()));
  }
};

const rewriteNotes = (change: (text: string, type: unknown) => string): void => {
  for (const title of notes()) {
    const text = $tw.wiki.getTiddlerText(title, "");
    if (change(text, $tw.wiki.getTiddler(title)?.fields.type) !== text) updateText(title, change);
  }
};

/** Keeps a renamed note's cards and drawn links, and a renamed canvas open with the links drawn on it. */
export const followCanvasRename = (from: string, to: string): void => {
  const canvases = listCanvases();
  for (const canvas of canvases) updateLayout(canvas, (layout) => renameNode(layout, from, to));
  const isCanvas = canvases.includes(from);
  rewriteNotes((text, type) => {
    const next = renameLinkTargets(text, from, to, type);
    return isCanvas ? renameCanvasLinks(next, from, to, type) : next;
  });
  if (isCanvas && readOpenCanvas() === from) openCanvas(to);
};

/** A canvas restored under a new title takes its drawn links along, unless another canvas has the old one. */
export const followCanvasRestore = (tags: string | undefined, from: string, to: string): void => {
  if (from === to || !tags?.includes(CANVAS_TAG) || listCanvases().includes(from)) return;
  rewriteNotes((text, type) => renameCanvasLinks(text, from, to, type));
};

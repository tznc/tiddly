/** Canvas reads and writes against the live `$tw.wiki`. */

import { CANVAS_OPEN_STATE_TITLE, CANVAS_TAG, type Layout, renameCanvasLinks, rewriteLayout } from "./canvas-core";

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

export const createCanvas = (): string => {
  let title = "Untitled";
  for (let n = 2; $tw.wiki.tiddlerExists(title); n++) title = `Untitled ${n}`;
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
export const updateText = (title: string, change: (text: string) => string): void => {
  if (!$tw.wiki.tiddlerExists(title)) return;
  for (const each of withDrafts(title)) {
    const prev = $tw.wiki.getTiddler(each);
    const text = change($tw.wiki.getTiddlerText(each, ""));
    $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: each, text }, $tw.wiki.getModificationFields?.()));
  }
};

/** Keeps a renamed canvas open, and the links drawn on it. Does nothing for a note that is no canvas. */
export const followCanvasRename = (from: string, to: string): void => {
  if (!listCanvases().includes(from)) return;
  for (const title of $tw.wiki.filterTiddlers("[all[tiddlers]!is[system]]")) {
    const text = $tw.wiki.getTiddlerText(title, "");
    if (renameCanvasLinks(text, from, to) !== text) updateText(title, (old) => renameCanvasLinks(old, from, to));
  }
  if (readOpenCanvas() === from) openCanvas(to);
};

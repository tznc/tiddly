/** Canvas reads and writes against the live `$tw.wiki`. */

import {
  CANVAS_OPEN_STATE_TITLE,
  CANVAS_TAG,
  type Layout,
  parseLayout,
  renameCanvasLinks,
  serializeLayout,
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

export const listCanvases = (): string[] =>
  $tw.wiki
    .getTiddlersWithTag(CANVAS_TAG)
    .slice()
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

/** Rewrites a canvas's layout, keeping its other fields. */
export const updateLayout = (canvas: string, change: (layout: Layout) => Layout): void => {
  const prev = $tw.wiki.getTiddler(canvas);
  const layout = change(parseLayout($tw.wiki.getTiddlerText(canvas, "{}")));
  $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title: canvas, text: serializeLayout(layout) }));
};

const draftsOf = (title: string): string[] =>
  $tw.wiki
    .filterTiddlers("[has[draft.of]]")
    .filter((draft) => $tw.wiki.getTiddler(draft)?.fields["draft.of"] === title);

/**
 * Rewrites a tiddler's text, keeping its other fields and stamping it as modified. Its open drafts get the
 * same change, or saving one would undo it.
 */
export const updateText = (title: string, change: (text: string) => string): void => {
  for (const each of [title, ...draftsOf(title)]) {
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

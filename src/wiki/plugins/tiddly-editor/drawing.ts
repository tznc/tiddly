/** "Insert drawing": creates an Excalidraw drawing tiddler for the tiddly-excalidraw plugin. */
import { EXCALIDRAW_TYPE, emptyScene, newDrawingTitle, serializeScene } from "../tiddly-excalidraw/excalidraw-core";

export interface DrawingTw {
  Wiki: { parsers: Record<string, unknown> };
  Tiddler: new (...parts: Record<string, unknown>[]) => unknown;
  wiki: { tiddlerExists(title: string): boolean; addTiddler(tiddler: unknown): void };
}

/** The command only makes sense while the drawings plugin is enabled and parses the type. */
export const drawingsAvailable = (tw: DrawingTw): boolean => Boolean(tw.Wiki.parsers[EXCALIDRAW_TYPE]);

export const createDrawingTiddler = (tw: DrawingTw): string => {
  const title = newDrawingTitle((candidate) => tw.wiki.tiddlerExists(candidate));
  tw.wiki.addTiddler(new tw.Tiddler({ title, type: EXCALIDRAW_TYPE, text: serializeScene(emptyScene()) }));
  return title;
};

export const hideDrawingWhenUnavailable = <T extends { id: string }>(items: T[], tw: DrawingTw): T[] =>
  drawingsAvailable(tw) ? items : items.filter((item) => item.id !== "drawing");

/** A live embed node when the editor has one (Markdown or wikitext), else `{{title}}` text. */
export const drawingEmbedContent = (nodes: Record<string, unknown>, title: string) => {
  if (nodes.embedBlock) return { type: "embedBlock", attrs: { title, syntax: "curly" } };
  if (nodes.transcludeBlock) return { type: "transcludeBlock", attrs: { title, template: null } };
  return `{{${title}}}`;
};

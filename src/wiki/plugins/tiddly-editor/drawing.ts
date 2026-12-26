/** "Insert drawing": creates an Excalidraw drawing tiddler for the tiddly-excalidraw plugin. */
import type { Editor } from "@tiptap/core";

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
export const embedContent = (editor: Editor, title: string) => {
  const { schema, selection } = editor.state;
  // Tables, and in wikitext also lists and quotes, are saved as lines of text and would lose an embed block.
  const asText = editor.isActive("table") || (Boolean(schema.nodes.transcludeBlock) && selection.$to.depth > 1);
  if (!asText && schema.nodes.embedBlock) return { type: "embedBlock", attrs: { title, syntax: "curly" } };
  if (!asText && schema.nodes.transcludeBlock) return { type: "transcludeBlock", attrs: { title, template: null } };
  // A text node, not a string: the Markdown editor would parse a string.
  return { type: "text", text: `{{${title}}}` };
};

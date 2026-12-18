/** Parses drawing tiddlers into an `<$excalidraw>` widget, so `{{My Diagram}}` shows the drawing. */
declare const exports: Record<string, unknown>;

import { EXCALIDRAW_TYPE } from "./excalidraw-core";

class ExcalidrawParser {
  tree: unknown[];
  source: string;
  type: string;

  constructor(type: string, text: string) {
    this.type = type;
    this.source = text;
    this.tree = [{ type: "excalidraw", attributes: { text: { type: "string", value: text } } }];
  }
}

exports[EXCALIDRAW_TYPE] = ExcalidrawParser;

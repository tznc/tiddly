/** Parses drawing tiddlers into an `<$excalidraw>` widget, so `{{My Diagram}}` shows the drawing. */
declare const exports: Record<string, unknown>;

import { EXCALIDRAW_TYPE, linkToTitle, parseScene } from "./excalidraw-core";

const HAS_ELEMENT_LINK = /"link"\s*:\s*"#/;
// TiddlyWiki re-reads the old and the new text of a changed tiddler more than once.
const recent = new Map<string, unknown[]>();

/** A link node for each element that points at a tiddler, for backlinks. The widget renders no children. */
const linkNodes = (text: string): unknown[] => {
  if (!HAS_ELEMENT_LINK.test(text)) return [];
  let nodes = recent.get(text);
  if (!nodes) {
    nodes = parseScene(text).elements.flatMap((element) => {
      const title = element.isDeleted ? null : linkToTitle(element.link);
      return title ? [{ type: "link", attributes: { to: { type: "string", value: title } } }] : [];
    });
    recent.set(text, nodes);
    if (recent.size > 2) recent.delete(recent.keys().next().value!);
  }
  return nodes;
};

class ExcalidrawParser {
  tree: unknown[];
  source: string;
  type: string;

  constructor(type: string, text: string) {
    this.type = type;
    this.source = text;
    this.tree = [
      {
        type: "excalidraw",
        attributes: { text: { type: "string", value: text } },
        // Read only when something walks the tree, so to show a drawing costs no extra parse.
        get children() {
          return linkNodes(text);
        },
      },
    ];
  }
}

exports[EXCALIDRAW_TYPE] = ExcalidrawParser;

/**
 * Standalone TW widget for outline-mode blocks (`<$tiddly-bullets-outline/>`).
 * Built to `$:/plugins/tiddly-app-bullets/bullets.js` (module-type: widget).
 *
 * The primary, interactive surface for outline blocks is the `outlineBlock` ProseMirror
 * node in tiddly-editor (see wikitext/nodes/outlineBlock.tsx), which renders inside the
 * WYSIWYG block editor. This widget is the fallback for contexts that render wikitext
 * outside that editor -- e.g. a transclusion preview (`WikitextPreview`'s
 * `$tw.wiki.makeWidget`) of a tiddler containing an outline block. Both mount the same
 * OutlineView component; see bullets-core.ts for the tree model.
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

import { createRoot, type Root } from "react-dom/client";
import { ROOT_ID } from "./bullets-core";
import { loadTree, OutlineView, UNNAMED } from "./OutlineView";

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: { browser?: boolean };

const Widget = require("$:/core/modules/widgets/widget.js").widget;

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  getVariable?(name: string): string | undefined;
  execute(): void;
  document: Document;
  domNodes: Element[];
  parentDomNode?: Element | null;
}

function BulletsOutlineWidget(this: WidgetInstance & { __root?: Root }, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
BulletsOutlineWidget.prototype = new Widget(undefined, undefined);

BulletsOutlineWidget.prototype.render = function (
  this: WidgetInstance & { __root?: Root },
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const rootTitle = String(this.getVariable?.("currentTiddler") ?? "");
  // Exports and previews render into TiddlyWiki's fake document, where React cannot draw.
  if (this.document !== document) {
    const list = rootTitle && writeOutline(this.document, rootTitle);
    if (!list) return;
    parent.insertBefore(list, nextSibling);
    this.domNodes.push(list);
    return;
  }
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  if (!rootTitle) return;
  this.__root = createRoot(container);
  this.__root.render(<OutlineView rootTitle={rootTitle} />);
};

/**
 * The outline as nested lists, with the lines under a closed line too. No wrapper: Markdown export shows
 * a <div> as ":::". TiddlyWiki's fake `appendChild` returns nothing.
 */
function writeOutline(page: Document, rootTitle: string): Element | undefined {
  const tree = loadTree(rootTitle);
  const write = (ids: string[]): Element => {
    const list = page.createElement("ul");
    for (const id of ids) {
      const { children, done } = tree[id];
      const item = page.createElement("li");
      list.appendChild(item);
      const line = done ? page.createElement("s") : item;
      if (done) item.appendChild(line);
      line.appendChild(page.createTextNode(UNNAMED.test(id) ? "" : id));
      if (children.length) item.appendChild(write(children));
    }
    return list;
  };
  const { children } = tree[ROOT_ID];
  return children.length ? write(children) : undefined;
}

BulletsOutlineWidget.prototype.execute = function () {};

BulletsOutlineWidget.prototype.refresh = function () {
  return false;
};

BulletsOutlineWidget.prototype.onDestroy = function (this: WidgetInstance & { __root?: Root }) {
  this.__root?.unmount?.();
  this.__root = undefined;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-bullets-outline"] = BulletsOutlineWidget;
}

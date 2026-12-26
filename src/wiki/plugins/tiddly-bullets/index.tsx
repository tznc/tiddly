/**
 * Standalone TW widget for outline-mode blocks (`<$tiddly-bullets-outline/>`).
 * Built to `$:/plugins/tiddly-bullets/bullets.js` (module-type: widget).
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
import { OutlineView } from "./OutlineView";

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: { browser?: boolean };

const Widget = require("$:/core/modules/widgets/widget.js").widget;

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  getVariable?(name: string): string | undefined;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  document: Document & { isTiddlyWikiFakeDom?: boolean };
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
  const container = this.document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  // React cannot mount into TiddlyWiki's fake DOM.
  if (this.document.isTiddlyWikiFakeDom) {
    container.textContent = "Bullet outline";
    return;
  }
  if (!rootTitle) return;
  this.__root = createRoot(container);
  this.__root.render(<OutlineView rootTitle={rootTitle} />);
};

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

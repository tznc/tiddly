/**
 * Anki CSV export manager widget for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-anki/anki.js` (module-type: widget).
 */
declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
};

import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { AnkiPage } from "./anki-page";

const Widget = require("$:/core/modules/widgets/widget.js").widget;

const AnkiManagerWidget = function (this: any, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
};
(AnkiManagerWidget as any).prototype = new Widget(undefined, undefined);
AnkiManagerWidget.prototype.render = function (parent: Element, nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root: Root = createRoot(container);
  this.__ankiRoot = root;
  root.render(React.createElement(AnkiPage));
};
AnkiManagerWidget.prototype.execute = function () {};
AnkiManagerWidget.prototype.refresh = function () {
  return false;
};
AnkiManagerWidget.prototype.destroy = function () {
  this.__ankiRoot?.unmount?.();
  this.__ankiRoot = null;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-anki-manager"] = AnkiManagerWidget;
}

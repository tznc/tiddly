/**
 * Flashcard review widget for TiddlyWiki 5: `<$tiddly-srs-review/>`.
 * Built to `$:/plugins/tiddly-srs/review.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.
declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: { browser?: boolean };

import React from "react";
import { createRoot, type Root } from "react-dom/client";

import { ReviewPage } from "./review-ui";

const Widget = require("$:/core/modules/widgets/widget.js").widget;

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  dispatchEvent(event: Record<string, unknown>): void;
  __srsRoot?: Root | null;
}

function SrsReviewWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
SrsReviewWidget.prototype = new Widget(undefined, undefined);

SrsReviewWidget.prototype.render = function (this: WidgetInstance, parent: Element, nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-srs-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root = createRoot(container);
  this.__srsRoot = root;
  const navigate = (title: string) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  root.render(React.createElement(ReviewPage, { navigate }));
};

SrsReviewWidget.prototype.execute = function () {};
SrsReviewWidget.prototype.refresh = function () {
  return false;
};
SrsReviewWidget.prototype.destroy = function (this: WidgetInstance) {
  this.__srsRoot?.unmount?.();
  this.__srsRoot = null;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-srs-review"] = SrsReviewWidget;
}

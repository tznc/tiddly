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

import { SrsHomeTile } from "./home-tile";
import { ReviewPage } from "./review-ui";
import { SRS_REVIEW_VIEW_TITLE } from "./srs-core";
import { selectDeck } from "./wiki-cards";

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
SrsReviewWidget.prototype.onDestroy = function (this: WidgetInstance) {
  this.__srsRoot?.unmount?.();
  this.__srsRoot = null;
};

function SrsHomeWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
SrsHomeWidget.prototype = new Widget(undefined, undefined);

SrsHomeWidget.prototype.render = function (this: WidgetInstance, parent: Element, nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-srs-home";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.__srsRoot = createRoot(container);
  this.renderTile();
};

SrsHomeWidget.prototype.renderTile = function (this: WidgetInstance) {
  const startReview = () => {
    // The tile counts every due card, so the review starts on "All cards".
    selectDeck("");
    window.dispatchEvent(
      new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title: SRS_REVIEW_VIEW_TITLE } }),
    );
  };
  this.__srsRoot?.render(React.createElement(SrsHomeTile, { startReview }));
};

SrsHomeWidget.prototype.execute = function () {};
SrsHomeWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  if (Object.keys(changedTiddlers).some((title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/"))) {
    this.renderTile();
  }
  return false;
};
SrsHomeWidget.prototype.onDestroy = SrsReviewWidget.prototype.onDestroy;

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-srs-review"] = SrsReviewWidget;
  exports["tiddly-srs-home"] = SrsHomeWidget;
}

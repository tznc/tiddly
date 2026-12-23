declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
};

import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { NEW_WORKFLOW_TITLE, notifyWorkflowsChanged, WorkflowsPage, type WorkflowWiki } from "./workflows";
import type { TwRequire } from "../lib/tw-widget";

const Widget = require("$:/core/modules/widgets/widget.js").widget;

interface WorkflowsPageWidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): unknown;
  execute(): void;
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changedTiddlers: Record<string, boolean>): boolean;
  onDestroy(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  wiki: WorkflowWiki;
  __workflowsRoot?: Root | null;
}

const WorkflowsPageWidget = function (this: WorkflowsPageWidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
};
WorkflowsPageWidget.prototype = new Widget(undefined, undefined);

WorkflowsPageWidget.prototype.render = function (
  this: WorkflowsPageWidgetInstance,
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root: Root = createRoot(container);
  this.__workflowsRoot = root;
  root.render(React.createElement(WorkflowsPage, { wiki: this.wiki, Tiddler: $tw.Tiddler }));
};

WorkflowsPageWidget.prototype.execute = function () {};

// Any tiddler save/delete that isn't purely transient (temp/state UI tiddlers) could be a
// workflow definition, a workflow run's own field update, or a tiddler a workflow touched --
// bump the page's live-refresh store so the list/status/history reflect it. The React tree
// itself decides what to re-fetch (see `notifyWorkflowsChanged` in ./workflows).
WorkflowsPageWidget.prototype.refresh = function (
  this: WorkflowsPageWidgetInstance,
  changedTiddlers: Record<string, boolean>,
) {
  const relevant = Object.keys(changedTiddlers).some(
    (title) => title === NEW_WORKFLOW_TITLE || (!title.startsWith("$:/temp/") && !title.startsWith("$:/state/")),
  );
  if (relevant) {
    notifyWorkflowsChanged();
  }
  return false;
};

WorkflowsPageWidget.prototype.onDestroy = function (this: WorkflowsPageWidgetInstance) {
  this.__workflowsRoot?.unmount?.();
  this.__workflowsRoot = null;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-workflows-page"] = WorkflowsPageWidget;
}

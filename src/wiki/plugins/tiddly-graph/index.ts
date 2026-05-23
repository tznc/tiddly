declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
};

import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { GraphPage, GraphInspector } from "./graph";

const Widget = require("$:/core/modules/widgets/widget.js").widget;

const GraphPageWidget = function (this: any, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
};
(GraphPageWidget as any).prototype = new Widget(undefined, undefined);
GraphPageWidget.prototype.render = function (parent: Element, nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root: Root = createRoot(container);
  this.__graphPageRoot = root;
  root.render(React.createElement(GraphPage, { navigate: (title: string) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title }) }));
};
GraphPageWidget.prototype.execute = function () {};
GraphPageWidget.prototype.refresh = function () {
  return false;
};
GraphPageWidget.prototype.destroy = function () {
  this.__graphPageRoot?.unmount?.();
  this.__graphPageRoot = null;
};

const GraphManagerWidget = function (this: any, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
};
(GraphManagerWidget as any).prototype = new Widget(undefined, undefined);
GraphManagerWidget.prototype.render = function (parent: Element, nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
};
GraphManagerWidget.prototype.execute = function () {};
GraphManagerWidget.prototype.refresh = function () {
  return false;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-graph-manager"] = GraphManagerWidget;
  exports["tiddly-graph-page"] = GraphPageWidget;
  exports["tiddly-graph-page-react"] = GraphPage;
  exports["tiddly-graph-inspector-react"] = GraphInspector;
}

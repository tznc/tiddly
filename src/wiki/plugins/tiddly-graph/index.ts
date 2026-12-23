declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
};

import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { GraphInspector } from "./graph";
import { GraphPage } from "./graph-page";
import type { TwRequire, TwWidget } from "../lib/tw-widget";

type GraphWidgetInstance = TwWidget & { __graphPageRoot?: Root | null };

const Widget = require("$:/core/modules/widgets/widget.js").widget;

const GraphPageWidget = function (this: GraphWidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
};
GraphPageWidget.prototype = new Widget(undefined, undefined);
GraphPageWidget.prototype.render = function (this: GraphWidgetInstance, parent: Element, nextSibling: Element | null) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root: Root = createRoot(container);
  this.__graphPageRoot = root;
  root.render(
    React.createElement(GraphPage, {
      navigate: (title: string) => {
        this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
        // The shell holds the story on the graph until it is asked to open another tiddler on its own.
        window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));
      },
    }),
  );
};
GraphPageWidget.prototype.execute = function () {};
GraphPageWidget.prototype.refresh = function () {
  return false;
};
GraphPageWidget.prototype.onDestroy = function (this: GraphWidgetInstance) {
  this.__graphPageRoot?.unmount?.();
  this.__graphPageRoot = null;
};

const GraphManagerWidget = function (this: GraphWidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
};
GraphManagerWidget.prototype = new Widget(undefined, undefined);
GraphManagerWidget.prototype.render = function (
  this: GraphWidgetInstance,
  parent: Element,
  nextSibling: Element | null,
) {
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

declare const $tw: {
  browser?: boolean;
};
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { TreePage } from "./tree-page";
import type { TwRequire } from "../lib/tw-widget";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class TreePageWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    container.style.height = "100%";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(React.createElement(TreePage));
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const significant = Object.keys(changedTiddlers).some(
      (title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/popup/"),
    );
    if (significant) {
      this.root?.render(React.createElement(TreePage));
    }
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-tree-page"] = TreePageWidget;
}

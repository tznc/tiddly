declare const $tw: {
  browser?: boolean;
  hooks?: { addHook(name: "th-navigating", hook: (event: { navigateTo?: string }) => unknown): void };
};
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { CanvasPane } from "./canvas-pane";
import { listCanvases, openCanvas } from "./canvas-wiki";
import type { TwRequire } from "../lib/tw-widget";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class CanvasPaneWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    container.className = "tiddly-canvas-pane";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(this.pane());
  }

  private pane() {
    return React.createElement(CanvasPane, {
      onOpen: (title: string) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title }),
      onEdit: (title: string) => this.dispatchEvent({ type: "tm-edit-tiddler", tiddlerTitle: title }),
    });
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const significant = Object.keys(changedTiddlers).some(
      (title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/popup/"),
    );
    if (significant) this.root?.render(this.pane());
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-canvas-pane"] = CanvasPaneWidget;
  // A canvas opened from anywhere shows in the pane, beside its note in the river.
  $tw.hooks?.addHook("th-navigating", (event) => {
    if (event.navigateTo && listCanvases().includes(event.navigateTo)) openCanvas(event.navigateTo);
    return event;
  });
}

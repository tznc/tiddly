import { createRoot, type Root } from "react-dom/client";

import { HistoryPanel } from "./history";
import type { TwRequire } from "../lib/tw-widget";
import { PreviewHost } from "../tiddly-editor/wikitext/WikitextPreview";

declare const $tw: {
  browser: boolean;
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class HistoryButtonWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    container.style.display = "inline-flex";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(
      <PreviewHost.Provider value={this}>
        <HistoryPanel title={this.getAttribute("tiddler")} />
      </PreviewHost.Provider>,
    );
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-history-button"] = HistoryButtonWidget;
}

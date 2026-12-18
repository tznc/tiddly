import { createRoot, type Root } from "react-dom/client";

import { ShareButton } from "./share";
import type { TwRequire } from "../lib/tw-widget";

declare const $tw: {
  browser: boolean;
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class ShareButtonWidget extends BaseWidget {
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
    this.root.render(<ShareButton />);
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-collab-share"] = ShareButtonWidget;
}

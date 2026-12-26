declare const $tw: {
  browser?: boolean;
};
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

import { createRoot, type Root } from "react-dom/client";
import type { ReactElement } from "react";
import { HostWidget } from "../components/anchor";
import { Board } from "./board";
import { shownAbove } from "./card-view";
import { TreePage } from "./tree-page";
import type { TwRequire } from "../lib/tw-widget";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

abstract class ReactTreeWidget extends BaseWidget {
  private root: Root | null = null;

  protected abstract readonly containerClass: string;
  protected abstract view(): ReactElement;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    container.className = this.containerClass;
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(this.view());
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (Object.keys(this.computeAttributes()).length > 0) {
      this.refreshSelf();
      return true;
    }
    const significant = Object.keys(changedTiddlers).some(
      (title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/popup/"),
    );
    if (significant) this.root?.render(this.view());
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

class TreePageWidget extends ReactTreeWidget {
  containerClass = "h-full";

  view(): ReactElement {
    return <TreePage />;
  }
}

/** The body of a tree note. `tiddly-wide` gives it the full width of the river. */
class TreeBoardWidget extends ReactTreeWidget {
  containerClass = "tiddly-wide h-[70vh] min-h-80";
  treeRoot = "";

  view(): ReactElement {
    this.treeRoot = this.getAttribute("tiddler", "");
    if (shownAbove(this, this.treeRoot)) {
      return <p className="text-xs text-muted-foreground">This tree is already shown above.</p>;
    }
    return (
      <HostWidget.Provider value={this}>
        <Board rootTitle={this.treeRoot} />
      </HostWidget.Provider>
    );
  }
}

if ($tw.browser) {
  exports["tiddly-tree-page"] = TreePageWidget;
  exports["tiddly-tree-board"] = TreeBoardWidget;
}

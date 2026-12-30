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
import { TREES_VARIABLE, treeCards, type CardWiki } from "./cards";
import type { TwRequire } from "../lib/tw-widget";

/** The parts of the core widget that an export needs. */
type Host = {
  document: Document & { isTiddlyWikiFakeDom?: boolean };
  wiki: CardWiki;
  getVariable(name: string): string | undefined;
  setVariable(name: string, value: string): void;
  makeChildWidgets(parseTreeNodes?: unknown[]): void;
  renderChildren(parent: Element, nextSibling: Element | null): void;
  refreshChildren(changedTiddlers: Record<string, boolean>): boolean;
};

/** The parse tree node that shows a card's text as blocks, in its own format. */
const cardNode = (card: string): object => ({
  type: "tiddler",
  attributes: { tiddler: { type: "string", value: card } },
  children: [{ type: "transclude", isBlock: true }],
});

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

abstract class ReactTreeWidget extends BaseWidget {
  private root: Root | null = null;

  protected abstract readonly containerClass: string;
  protected abstract view(): ReactElement;

  /** The cards that an export holds in place of the widget. */
  protected cards(): string[] {
    return [];
  }

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    // An export or a preview renders into a fake DOM, where React cannot run.
    const host = this as unknown as Host;
    if (host.document.isTiddlyWikiFakeDom) {
      host.makeChildWidgets(this.cards().map(cardNode));
      host.renderChildren(parent, nextSibling);
      return;
    }
    const container = host.document.createElement("div");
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

/** The body of a tree note. `tiddly-wide` gives it the full width of the river. */
class TreeBoardWidget extends ReactTreeWidget {
  containerClass = "tiddly-wide h-[70vh] min-h-80";
  treeRoot = "";

  private rootTitle(): string {
    return this.getAttribute("tiddler", this.getVariable("currentTiddler") ?? "");
  }

  view(): ReactElement {
    this.treeRoot = this.rootTitle();
    if (shownAbove(this, this.treeRoot)) {
      return <p className="text-xs text-muted-foreground">This tree is already shown above.</p>;
    }
    return (
      <HostWidget.Provider value={this}>
        <Board rootTitle={this.treeRoot} />
      </HostWidget.Provider>
    );
  }

  protected cards(): string[] {
    const host = this as unknown as Host;
    const root = this.rootTitle();
    const trees: string[] = JSON.parse(host.getVariable(TREES_VARIABLE) || "[]");
    if (trees.includes(root)) return [];
    host.setVariable(TREES_VARIABLE, JSON.stringify([...trees, root]));
    return treeCards(host.wiki, root);
  }
}

/** Shows what is in it, the text of a tree, once there is some. Clearing the text must not take its editor away. */
class TreeIntroWidget extends BaseWidget {
  private open = false;

  private hasText(): boolean {
    const { wiki, getVariable } = this as unknown as Host;
    const note = wiki.getTiddler(getVariable.call(this, "currentTiddler") ?? "");
    return String(note?.fields.text ?? "").trim() !== "";
  }

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.execute();
    (this as unknown as Host).renderChildren(parent, nextSibling);
  }

  execute(): void {
    this.open ||= this.hasText();
    (this as unknown as Host).makeChildWidgets(this.open ? undefined : []);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (!this.open && this.hasText()) {
      this.refreshSelf();
      return true;
    }
    return (this as unknown as Host).refreshChildren(changedTiddlers);
  }
}

if ($tw.browser) {
  exports["tiddly-tree-intro"] = TreeIntroWidget;
  exports["tiddly-tree-board"] = TreeBoardWidget;
}

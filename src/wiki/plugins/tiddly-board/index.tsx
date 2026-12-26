declare const $tw: {
  browser?: boolean;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: BoardWiki & {
    parseText(type: string, text: string): unknown;
    makeWidget(parser: unknown, options: Record<string, unknown>): TwWidget;
  };
};
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

import { createRoot, type Root } from "react-dom/client";

import type { TwRequire, TwWidget } from "../lib/tw-widget";
import { BoardView, type BoardWiki } from "./board";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** `<$tiddly-board tiddler=…/>`: a board tiddler as columns of cards. */
class BoardWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  declare parentWidget?: unknown;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler") || this.getVariable("currentTiddler");
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    // A board whose text shows it again, directly or through another board, would draw itself without end.
    for (let above = this.parentWidget; above; above = (above as BoardWidget).parentWidget) {
      if (!(above instanceof BoardWidget) || above.title !== this.title) continue;
      container.className = "text-[12px] text-muted-foreground";
      container.textContent = "This board is already shown above.";
      return;
    }
    this.root = createRoot(container);
    this.root.render(
      <BoardView
        Tiddler={$tw.Tiddler}
        navigate={(title) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title })}
        renderText={this.renderText}
        title={this.title}
        wiki={$tw.wiki}
      />,
    );
  }

  private renderText = (element: HTMLElement, text: string, type: string) => {
    const parser = $tw.wiki.parseText(type || "text/vnd.tiddlywiki", text);
    const widget = $tw.wiki.makeWidget(parser, { document, parentWidget: this });
    widget.render(element, null);
    return () => widget.destroy?.();
  };

  // BoardView follows changes to the board and its notes itself.
  refresh(): boolean {
    if (Object.keys(this.computeAttributes()).length === 0) return false;
    this.refreshSelf();
    return true;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-board"] = BoardWidget;
}

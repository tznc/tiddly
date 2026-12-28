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
import { boardProblem, BoardView, type BoardWiki } from "./board";
import { parseBoard } from "./board-core";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** `<$tiddly-board tiddler=…/>`: a board tiddler as columns of cards. */
class BoardWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  declare parentWidget?: unknown;
  declare document: Document;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler") || this.getVariable("currentTiddler");
    // Previews and exports render into TiddlyWiki's fake document, where React cannot draw.
    if (this.document !== document) return this.writeText(parent, nextSibling);
    const container = this.document.createElement("div");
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

  /** The board as headings and lists, or why there is none. No wrapper: Markdown export shows a <div> as ":::". */
  private writeText(parent: Element, nextSibling: Element | null): void {
    const append = (into: Element | null, tag: string, text = "") => {
      const element = this.document.createElement(tag);
      if (into)
        into.appendChild(element); // TiddlyWiki's fake appendChild returns nothing.
      else {
        parent.insertBefore(element, nextSibling);
        this.domNodes.push(element);
      }
      if (text) element.appendChild(this.document.createTextNode(text));
      return element;
    };
    const problem = boardProblem($tw.wiki, this.title);
    if (problem) {
      append(null, "p", problem);
      return;
    }
    const { text, type } = $tw.wiki.getTiddler(this.title)!.fields;
    for (const column of parseBoard({ text: String(text ?? ""), type: String(type ?? "") }).columns) {
      append(null, "h3", column.name);
      if (!column.cards.length) continue;
      const list = append(null, "ul");
      for (const card of column.cards) append(list, "li", card.title);
    }
  }

  private renderText = (element: HTMLElement, text: string, type: string) => {
    const parser = $tw.wiki.parseText(type || "text/vnd.tiddlywiki", text);
    const widget = $tw.wiki.makeWidget(parser, { document, parentWidget: this });
    widget.render(element, null);
    // This tree is apart from the page's, so wiki changes do not reach it by themselves.
    const onChange = (changes: Record<string, unknown>) => widget.refresh(changes as Record<string, boolean>);
    $tw.wiki.addEventListener("change", onChange);
    return () => {
      $tw.wiki.removeEventListener("change", onChange);
      widget.destroy?.();
    };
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

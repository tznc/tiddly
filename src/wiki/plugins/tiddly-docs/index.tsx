import { createRoot, type Root } from "react-dom/client";

import { ExportButton } from "./export-dialog";
import { Outline, type OutlineWiki } from "./outline";
import { parseTwList } from "../shared-tags";
import type { TwRequire } from "../lib/tw-widget";

declare const $tw: {
  browser: boolean;
  wiki: OutlineWiki & {
    addTiddler(tiddler: unknown): void;
    getModificationFields(): Record<string, unknown>;
  };
  Tiddler: new (...fields: Record<string, unknown>[]) => unknown;
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class DocsExportButtonWidget extends BaseWidget {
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
    this.root.render(<ExportButton title={this.getAttribute("tiddler")} />);
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

/** `<$tiddly-docs-outline tiddler=…/>`: the section list of a document tiddler. */
class DocsOutlineWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  private list: string[] = [];

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler");
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.draw();
  }

  private draw(): void {
    this.list = parseTwList($tw.wiki.getTiddler(this.title)?.fields.list);
    const wiki: OutlineWiki = {
      getTiddler: (title) => $tw.wiki.getTiddler(title),
      addTiddler: (fields) =>
        $tw.wiki.addTiddler(
          new $tw.Tiddler(fields, $tw.wiki.getModificationFields()),
        ),
    };
    const onNavigate = (to: string) =>
      this.dispatchEvent({
        type: "tm-navigate",
        navigateTo: to,
        navigateFromTitle: this.title,
      });
    this.root?.render(
      <Outline
        title={this.title}
        list={this.list}
        wiki={wiki}
        onNavigate={onNavigate}
      />,
    );
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (
      changedTiddlers[this.title] ||
      this.list.some((title) => changedTiddlers[title])
    )
      this.draw();
    return false;
  }

  destroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-docs-export-button"] = DocsExportButtonWidget;
  exports["tiddly-docs-outline"] = DocsOutlineWidget;
}

// TiddlyWiki widgets: <$tiddly-editor/> and <$tiddly-title-editor/>
// module-type: widget — bundled by esbuild; React is inlined; TW widget base is external.
import { createRoot, type Root } from "react-dom/client";

import Editor from "./Editor";

declare const require: (path: string) => any;
declare const exports: Record<string, unknown>;

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
    filterTiddlers(filter: string): string[];
  };
};
const BaseWidget: any = require("$:/core/modules/widgets/widget.js").widget;


class Widget extends BaseWidget {
  root: Root | undefined = undefined
  render(parent: Element, nextSibling: Element | null): void {

    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    const name = this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler");
    const tiddler = ($tw.wiki as any).getTiddler(name);

    console.log("Editor plugin is rendering")
    return this.root.render(
      <Editor tiddler={tiddler}/>
    )
  }
  refresh(_changedTiddlers: Record<string, boolean>) {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
  }
}

exports["tiddly-editor"] = Widget;

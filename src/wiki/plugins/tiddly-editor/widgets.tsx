// <$tiddly-editor/> / <$tiddly-title-editor/> — bundled with `$:/plugins/tiddly-shell/widgets`.
import { createRoot, type Root } from "react-dom/client";

import Editor from "./Editor";
import { TitleEditor } from "./title-editor";

declare const require: (path: string) => any;

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
    filterTiddlers(filter: string): string[];
  };
};

const BaseWidget: any = require("$:/core/modules/widgets/widget.js").widget;

export class TiddlyEditorWidget extends BaseWidget {
  root: Root | undefined = undefined;
  render(parent: Element, nextSibling: Element | null): void {
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    const name = this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler");
    const tiddler = $tw.wiki.getTiddler(name);

    return this.root.render(<Editor tiddler={tiddler} />);
  }
  refresh(_changedTiddlers: Record<string, boolean>) {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
  }
}

export class TiddlyTitleEditorWidget extends BaseWidget {
  root: Root | undefined = undefined;
  render(parent: Element, nextSibling: Element | null): void {
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    const name =
      String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim() ||
      "";
    const readonly = this.getAttribute("readonly") === "yes";

    return this.root.render(<TitleEditor draftTitle={name} readonly={readonly} />);
  }
  refresh(_changedTiddlers: Record<string, boolean>) {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
  }
}

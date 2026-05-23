import { createRoot, type Root } from "react-dom/client";

import Editor from "./Editor";
import { TitleEditor } from "./title-editor";

declare const require: (path: string) => any;

declare const $tw: {
  browser: boolean | Record<string, unknown>;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

const BaseWidget: any = require("$:/core/modules/widgets/widget.js").widget;

class TiddlyEditorWidget extends BaseWidget {
  root: Root | undefined;

  render(parent: Element, nextSibling: Element | null): void {
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);

    const title = String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim();
    const readonly = this.getAttribute("readonly") === "yes";
    const tiddler = title ? $tw.wiki.getTiddler(title) : undefined;

    this.root.render(<Editor tiddlerTitle={title} tiddler={tiddler} readonly={readonly} />);
  }

  refresh(_changedTiddlers: Record<string, boolean>) {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
  }
}

class TiddlyTitleEditorWidget extends BaseWidget {
  root: Root | undefined;

  render(parent: Element, nextSibling: Element | null): void {
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);

    const title = String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim();

    this.root.render(<TitleEditor tiddlerTitle={title} />);
  }

  refresh(_changedTiddlers: Record<string, boolean>) {
    return false;
  }

  destroy(): void {
    this.root?.unmount();
  }
}

declare const exports: Record<string, unknown>;

exports["tiddly-editor"] = TiddlyEditorWidget;
exports["tiddly-title-editor"] = TiddlyTitleEditorWidget;

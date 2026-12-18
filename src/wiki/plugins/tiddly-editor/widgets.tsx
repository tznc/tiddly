import { createRoot, type Root } from "react-dom/client";

import Editor from "./Editor";
import { TitleEditor } from "./title-editor";
import type { TwRequire } from "../lib/tw-widget";

declare const require: TwRequire;

declare const $tw: {
  browser: boolean | Record<string, unknown>;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class TiddlyEditorWidget extends BaseWidget {
  root: Root | undefined;
  title = "";
  // The text the editor holds: set at render and on each of its own saves.
  editorText = "";

  render(parent: Element, nextSibling: Element | null): void {
    // refreshSelf() renders again into parentDomNode.
    this.parentDomNode = parent;
    // The base widget's render() calls execute(), whose default implementation never
    // populates this.attributes — computeAttributes() must be called explicitly, or
    // getAttribute() silently returns the default for every attribute (e.g. `readonly`
    // always reads as unset, even when the markup sets readonly="yes").
    this.computeAttributes();

    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);

    const title = String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim();
    const readonly = this.getAttribute("readonly") === "yes";
    const tiddler = title ? $tw.wiki.getTiddler(title) : undefined;
    this.title = title;
    this.editorText = String(tiddler?.fields.text ?? "");

    this.root.render(<Editor tiddlerTitle={title} tiddler={tiddler} readonly={readonly} onSave={this.onSave} />);
  }

  onSave = (text: string) => {
    this.editorText = text;
  };

  refresh(changedTiddlers: Record<string, boolean>) {
    const changedAttributes = this.computeAttributes();
    // Re-render when the text changes from outside the editor: a sync from
    // disk, or the shadow tiddler that the file on disk replaces.
    const changedOutside =
      changedTiddlers[this.title] && String($tw.wiki.getTiddler(this.title)?.fields.text ?? "") !== this.editorText;
    if (Object.keys(changedAttributes).length > 0 || changedOutside) {
      this.refreshSelf();
      return true;
    }
    return false;
  }

  // The base destroy() calls this, then removes the container.
  onDestroy(): void {
    this.root?.unmount();
  }
}

class TiddlyTitleEditorWidget extends BaseWidget {
  root: Root | undefined;

  render(parent: Element, nextSibling: Element | null): void {
    this.computeAttributes();

    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);

    const title = String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim();

    this.root.render(<TitleEditor tiddlerTitle={title} onRenamed={(from, to) => this.renamed(from, to)} />);
  }

  // The story river's navigator is an ancestor of this widget, not of
  // $tw.rootWidget: open the new title where the old one was, then close it.
  renamed(oldTitle: string, newTitle: string): void {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: newTitle, navigateFromTitle: oldTitle });
    this.dispatchEvent({ type: "tm-close-tiddler", tiddlerTitle: oldTitle });
  }

  refresh(_changedTiddlers: Record<string, boolean>) {
    const changedAttributes = this.computeAttributes();
    if (Object.keys(changedAttributes).length > 0) {
      this.refreshSelf();
      return true;
    }
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
  }
}

declare const exports: Record<string, unknown>;

exports["tiddly-editor"] = TiddlyEditorWidget;
exports["tiddly-title-editor"] = TiddlyTitleEditorWidget;

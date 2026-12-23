import { createRoot, type Root } from "react-dom/client";

import Editor, { readRichNote, TEXT_STYLES } from "./Editor";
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

// Draws a note with TiddlyWiki itself, and opens its plain source with an Edit button.
const SOURCE_NOTE = {
  type: "transclude",
  isBlock: true,
  attributes: { $tiddler: { type: "string", value: "$:/plugins/tiddly-editor/SourceNote" } },
};

class TiddlyEditorWidget extends BaseWidget {
  declare addEventListeners: (listeners: { type: string; handler: (event: { param?: string }) => boolean }[]) => void;
  declare setVariable: (name: string, value: string) => void;
  declare makeChildWidgets: (nodes: unknown[]) => void;
  declare renderChildren: (parent: Element, nextSibling: Element | null) => void;
  declare refreshChildren: (changed: Record<string, boolean>) => boolean;
  declare findFirstDomNode: () => HTMLElement | null;
  root: Root | undefined;
  title = "";
  // The text the editor holds: set at render and on each of its own saves.
  editorText = "";
  /** True while the user types in the note's plain source. */
  sourceOpen = false;

  render(parent: Element, nextSibling: Element | null): void {
    // refreshSelf() renders again into parentDomNode.
    this.parentDomNode = parent;
    // The base widget's render() calls execute(), whose default implementation never
    // populates this.attributes — computeAttributes() must be called explicitly, or
    // getAttribute() silently returns the default for every attribute (e.g. `readonly`
    // always reads as unset, even when the markup sets readonly="yes").
    this.computeAttributes();

    const title = String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim();
    const readonly = this.getAttribute("readonly") === "yes";
    const tiddler = title ? $tw.wiki.getTiddler(title) : undefined;
    this.title = title;
    this.editorText = String(tiddler?.fields.text ?? "");

    const note = this.sourceOpen ? undefined : readRichNote(title, tiddler?.fields);
    if (!note) {
      this.addEventListeners([{ type: "tm-tiddly-source", handler: this.onSourceButton }]);
      this.setVariable("currentTiddler", title);
      this.setVariable("tiddly-text-styles", TEXT_STYLES);
      this.setVariable("tiddly-source-mode", this.sourceOpen ? "edit" : readonly ? "readonly" : "view");
      this.makeChildWidgets([SOURCE_NOTE]);
      this.renderChildren(parent, nextSibling);
      return;
    }

    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(
      <Editor tiddlerTitle={title} tiddler={tiddler} note={note} readonly={readonly} onSave={this.onSave} />,
    );
  }

  onSave = (text: string) => {
    this.editorText = text;
  };

  onSourceButton = ({ param }: { param?: string }): boolean => {
    this.sourceOpen = param === "open";
    this.refreshSelf();
    const source = this.sourceField();
    // Start at the top with nothing selected: TiddlyWiki's own focus="yes" selects the whole note.
    source?.setSelectionRange(0, 0);
    (source ?? this.findFirstDomNode()?.querySelector<HTMLElement>(".tiddly-source-button"))?.focus();
    return false;
  };

  sourceField = () => (this.sourceOpen ? this.findFirstDomNode()?.querySelector("textarea") : undefined);

  refresh(changedTiddlers: Record<string, boolean>) {
    const changedAttributes = this.computeAttributes();
    this.editorText = this.sourceField()?.value ?? this.editorText;
    // Re-render when the text changes from outside the editor: a sync from
    // disk, or the shadow tiddler that the file on disk replaces.
    const changedOutside =
      changedTiddlers[this.title] && String($tw.wiki.getTiddler(this.title)?.fields.text ?? "") !== this.editorText;
    if (Object.keys(changedAttributes).length > 0 || changedOutside) {
      this.refreshSelf();
      return true;
    }
    return this.refreshChildren(changedTiddlers);
  }

  // The base destroy() calls this, then removes the container.
  onDestroy(): void {
    this.root?.unmount();
    this.root = undefined;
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

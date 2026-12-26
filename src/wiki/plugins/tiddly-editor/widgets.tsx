import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { JSONContent, Editor as TiptapEditor, TiptapEditorHTMLElement } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";

import Editor, { readRichNote, TEXT_STYLES } from "./Editor";
import { targetTitle } from "./note-links";
import { TitleEditor } from "./title-editor";
import { PreviewHost } from "./wikitext/WikitextPreview";
import type { TwRequire } from "../lib/tw-widget";
import { NAME_NOTE_TITLE } from "../shared-utils";

declare const require: TwRequire;

declare const $tw: {
  browser: boolean | Record<string, unknown>;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
};

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

// Draws a note with TiddlyWiki itself, and opens its plain source with an Edit button.
const SOURCE_NOTE = {
  type: "transclude",
  isBlock: true,
  attributes: { $tiddler: { type: "string", value: "$:/plugins/tiddly-editor/SourceNote" } },
};

// A rename draws the note again under its new title. The new body takes over from `editor`, the old one:
// its cursor, and the keys it took before the page was drawn again.
let renaming: { from: string; to: string; editor?: TiptapEditor } | undefined;

/** Draws `node`, then runs `focus`, before the browser reads the next key. The widget is in the page once a refresh ends. */
function drawThen(root: Root, node: ReactElement, focus: () => void): void {
  queueMicrotask(() => {
    flushSync(() => root.render(node));
    focus();
  });
}

const textEditorIn = (element: Element | null): TiptapEditor | undefined =>
  element?.querySelector<TiptapEditorHTMLElement>(".ProseMirror")?.editor ?? undefined;

/** Points the links in an editor's body at a note's new title, as `relinkText` does for its source. */
const relinkBody = (body: JSONContent, from: string, to: string): JSONContent => {
  // A Markdown note also has "#Title" and "My%20Title".
  const linksFrom = (mark: { type: string; attrs?: Record<string, unknown> }) =>
    mark.type === "link" && targetTitle(String(mark.attrs?.href)) === from;
  const isLink = body.marks?.some(linksFrom);
  return {
    ...body,
    ...(body.content && { content: body.content.map((node) => relinkBody(node, from, to)) }),
    ...(isLink && {
      marks: body.marks!.map((mark) => (linksFrom(mark) ? { ...mark, attrs: { ...mark.attrs, href: to } } : mark)),
      text: body.text === from ? to : body.text,
    }),
  };
};

/** Where the browser's cursor is in the text. ProseMirror may not have read a new tap yet. */
function caretIn({ view }: TiptapEditor): number | undefined {
  const selection = window.getSelection();
  return selection?.focusNode && view.dom.contains(selection.focusNode)
    ? view.posAtDOM(selection.focusNode, selection.focusOffset)
    : undefined;
}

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

    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);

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
      this.renderChildren(container, null);
      return;
    }

    this.root = createRoot(container);
    const editor = (
      <Editor tiddlerTitle={title} tiddler={tiddler} note={note} readonly={readonly} onSave={this.onSave} />
    );
    if (renaming?.to !== title) {
      this.root.render(<PreviewHost.Provider value={this}>{editor}</PreviewHost.Provider>);
      return;
    }
    const body = renaming.editor && relinkBody(renaming.editor.getJSON(), renaming.from, renaming.to);
    const caret = renaming.editor && caretIn(renaming.editor);
    // False when the user went from the title to the app around the wiki, or to another window.
    const inWiki = document.hasFocus();
    drawThen(this.root, <PreviewHost.Provider value={this}>{editor}</PreviewHost.Provider>, () => {
      const target = textEditorIn(container);
      if (!target) return;
      if (body && JSON.stringify(body) !== JSON.stringify(target.getJSON())) target.commands.setContent(body);
      const { state, view } = target;
      if (caret !== undefined) {
        const at = state.doc.resolve(Math.min(caret, state.doc.content.size));
        view.dispatch(state.tr.setSelection(Selection.near(at)));
      }
      if (inWiki) view.focus();
    });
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
  title = "";

  render(parent: Element, nextSibling: Element | null): void {
    this.computeAttributes();

    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);

    this.title = String(this.getAttribute("tiddler") ?? this.getVariable?.("currentTiddler") ?? "").trim();
    this.root.render(this.editor());
    this.nameNote();
  }

  editor(): ReactElement {
    return <TitleEditor tiddlerTitle={this.title} onRenamed={(...change) => this.renamed(...change)} />;
  }

  // New note asks for the cursor in the title, with the text selected so that typing replaces it.
  nameNote(): void {
    if ($tw.wiki.getTiddlerText(NAME_NOTE_TITLE) !== this.title || !this.root) return;
    $tw.wiki.deleteTiddler(NAME_NOTE_TITLE);
    drawThen(this.root, this.editor(), () => {
      const title = (this.domNodes[0] as Element).querySelector<HTMLElement>(".tc-title")!;
      title.focus();
      window.getSelection()?.selectAllChildren(title);
    });
  }

  // The story river's navigator is an ancestor of this widget, not of
  // $tw.rootWidget: open the new title where the old one was, then close it.
  renamed(oldTitle: string, newTitle: string, toBody: boolean): void {
    if (toBody) {
      const note = (this.domNodes[0] as Element).closest(".tc-tiddler-frame");
      renaming = { from: oldTitle, to: newTitle, editor: textEditorIn(note) };
    }
    this.dispatchEvent({ type: "tm-navigate", navigateTo: newTitle, navigateFromTitle: oldTitle });
    this.dispatchEvent({ type: "tm-close-tiddler", tiddlerTitle: oldTitle });
    // Runs after the refresh, for a note whose body is not a text editor.
    setTimeout(() => (renaming = undefined));
  }

  refresh(changedTiddlers: Record<string, boolean>) {
    const changedAttributes = this.computeAttributes();
    if (Object.keys(changedAttributes).length > 0) {
      this.refreshSelf();
      return true;
    }
    if (changedTiddlers[NAME_NOTE_TITLE]) this.nameNote();
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
  }
}

declare const exports: Record<string, unknown>;

exports["tiddly-editor"] = TiddlyEditorWidget;
exports["tiddly-title-editor"] = TiddlyTitleEditorWidget;

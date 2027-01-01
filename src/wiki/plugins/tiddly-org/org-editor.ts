/**
 * `<$org-source-editor tiddler=…>`: a CodeMirror 6 editor for `text/x-org` drafts, with Org
 * highlighting and outline keys: TAB folds/unfolds the heading's subtree, M-Up/M-Down move the
 * subtree, M-Left/M-Right promote/demote the heading. Outside a browser it renders its children
 * (a plain `<$edit-text>`) instead.
 * Built to `$:/plugins/tiddly-app-org/org-editor.js` (module-type: widget).
 */
import { history } from "@codemirror/commands";
import {
  codeFolding,
  HighlightStyle,
  foldable,
  foldedRanges,
  foldEffect,
  syntaxHighlighting,
  unfoldEffect,
} from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { tags } from "@orgajs/cm-lang";
import type { TwRequire } from "../lib/tw-widget";
import { orgLanguage } from "./highlight-parser";
import { moveSubtree, type OutlineEdit, shiftHeading } from "./outline";
import { lineSeparatorOf, sourceExtensions } from "./source-safety";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser: boolean;
  platform: { isMac?: boolean };
  hooks: { addHook(name: string, hook: (event: { param?: string; tiddlerTitle?: string }) => unknown): void };
};

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string): string | undefined;
  setText(title: string, field: string, index: undefined, value: string): void;
};

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

// The note that the user last asked to edit. A redraw or a restored draft must not take the focus.
let asked: string | undefined;
$tw.hooks.addHook("th-editing-tiddler", (event) => {
  if (event) asked = event.param || event.tiddlerTitle;
  return event;
});

/** TAB on a heading line: unfold it if folded, else fold its subtree. */
const cycleFold = (view: EditorView): boolean => {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (!/^\*+\s/.test(line.text)) return false;
  let folded: { from: number; to: number } | undefined;
  foldedRanges(view.state).between(line.to, line.to, (from, to) => {
    folded = { from, to };
  });
  const range = folded ?? foldable(view.state, line.from, line.to);
  if (range)
    view.dispatch({
      effects: (folded ? unfoldEffect : foldEffect).of(range),
    });
  return true;
};

/** Runs an outline edit at the cursor's line, keeping the cursor's column. */
const outline =
  (edit: (lines: string[], line: number) => OutlineEdit | null) =>
  (view: EditorView): boolean => {
    const { doc, selection } = view.state;
    const at = doc.lineAt(selection.main.head);
    const lines = doc.toString().split("\n");
    const result = edit(lines, at.number - 1);
    if (!result) return false;
    lines.splice(result.start, result.end - result.start, ...result.lines);
    let anchor = 0;
    for (let i = 0; i < result.cursor; i++) anchor += lines[i].length + 1;
    const column = selection.main.head - at.from;
    view.dispatch({
      changes: {
        from: doc.line(result.start + 1).from,
        to: doc.line(result.end).to,
        insert: result.lines.join(view.state.lineBreak),
      },
      selection: {
        anchor: anchor + Math.min(column, lines[result.cursor].length),
      },
      scrollIntoView: true,
    });
    return true;
  };

/** Org highlighting in the app's theme colours (CodeMirror's default underlines whole headings). */
const orgHighlight = HighlightStyle.define([
  { tag: tags.heading, fontWeight: "600", color: "var(--primary)" },
  { tag: tags.processingInstruction, opacity: "0.55" },
  { tag: tags.link, color: "var(--primary)", textDecoration: "underline" },
  { tag: tags.attributeName, color: "var(--muted-foreground)" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.underline, textDecoration: "underline" },
]);

const orgKeymap = keymap.of([
  { key: "Tab", run: cycleFold },
  { key: "Alt-ArrowUp", run: outline((l, i) => moveSubtree(l, i, -1)) },
  { key: "Alt-ArrowDown", run: outline((l, i) => moveSubtree(l, i, 1)) },
  { key: "Alt-ArrowLeft", run: outline((l, i) => shiftHeading(l, i, -1)) },
  { key: "Alt-ArrowRight", run: outline((l, i) => shiftHeading(l, i, 1)) },
]);

class OrgSourceEditorWidget extends BaseWidget {
  declare wiki: Wiki;
  declare parseTreeNode: { children?: unknown[] };
  declare makeChildWidgets: (nodes?: unknown[]) => void;
  declare renderChildren: (parent: Element, next: Element | null) => void;
  declare refreshChildren: (changed: Record<string, boolean>) => boolean;
  declare document: Document;
  private view?: EditorView;
  private title = "";

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
    if (!$tw.browser) {
      this.makeChildWidgets(this.parseTreeNode.children);
      this.renderChildren(parent, nextSibling);
      return;
    }
    const host = this.document.createElement("div");
    host.className = "tiddly-org-source";
    parent.insertBefore(host, nextSibling);
    this.domNodes.push(host);
    this.view = new EditorView({
      parent: host,
      state: this.createState(this.wiki.getTiddlerText(this.title) ?? ""),
    });
    const alt = $tw.platform.isMac ? "⌥" : "Alt+";
    const hint = this.document.createElement("p");
    hint.className = "tiddly-org-keys";
    hint.textContent = `Tab folds a heading · ${alt}↑↓ moves it · ${alt}←→ changes its level`;
    host.append(hint);
    if (asked !== undefined && this.wiki.getTiddler(this.title)?.fields["draft.of"] === asked) {
      asked = undefined;
      // The note is not in the page until TiddlyWiki has drawn all of it.
      queueMicrotask(() => {
        if (!this.view || this.document.activeElement?.matches("input, textarea, [contenteditable]")) return;
        // At the end, as in the Markdown editor: text typed at the start would break a #+TITLE line.
        this.view.dispatch({ selection: { anchor: this.view.state.doc.length } });
        this.view.focus();
      });
    }
  }

  private createState(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        orgKeymap,
        history(),
        sourceExtensions(doc),
        orgLanguage(),
        codeFolding(),
        syntaxHighlighting(orgHighlight),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": "Org source" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) this.wiki.setText(this.title, "text", undefined, update.state.sliceDoc());
        }),
      ],
    });
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (Object.keys(this.computeAttributes()).length) {
      this.refreshSelf();
      return true;
    }
    const text = this.wiki.getTiddlerText(this.title) ?? "";
    if (this.view && changedTiddlers[this.title] && text !== this.view.state.sliceDoc()) {
      // Line endings are fixed per state, so a change of them needs a new one.
      if (lineSeparatorOf(text) !== this.view.state.lineBreak) this.view.setState(this.createState(text));
      else
        this.view.dispatch({
          changes: { from: 0, to: this.view.state.doc.length, insert: text },
        });
    }
    return this.view ? false : this.refreshChildren(changedTiddlers);
  }

  onDestroy(): void {
    this.view?.destroy();
  }
}

exports["org-source-editor"] = OrgSourceEditorWidget;

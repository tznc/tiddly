import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { JSONContent, Editor as TiptapEditor, TiptapEditorHTMLElement } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";

import Editor, { readRichNote, saveText } from "./Editor";
import { offerCompletion } from "./completion-menu";
import { readNames } from "./completion-names";
import { drawLikeEditor } from "./drawn";
import { holdText } from "./held-text";
import { addressFor, targetTitle } from "./note-links";
import { lockReading, READING_CLASSES } from "./reading";
import { TaskLine } from "./task-line";
import { TitleEditor } from "./title-editor";
import { PreviewHost } from "./wikitext/WikitextPreview";
import { DRAWN_STYLES } from "../lib/text-styles";
import type { TwRequire } from "../lib/tw-widget";
import { NAME_NOTE_TITLE } from "../shared-utils";
import { orgEnabled } from "../tiddly-org/enabled";
import { readUnwrittenNote, type UnwrittenNoteTw } from "../unwritten-note";

declare const require: TwRequire;

declare const $tw: {
  browser: boolean | Record<string, unknown>;
  utils: { getAnimationDuration(): number; resizeTextAreaToFit(area: Element, minHeight: string): void };
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
    addTiddler(tiddler: unknown): void;
    addToHistory(title: string): void;
    deleteTiddler(title: string): void;
    getTiddlerList(title: string): string[];
    getTiddlerDataCached(title: string, fallback: unknown[]): unknown[];
  };
};

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

// Draws a note with TiddlyWiki itself, and opens its plain source with an Edit button.
const SOURCE_NOTE = {
  type: "transclude",
  isBlock: true,
  attributes: { $tiddler: { type: "string", value: "$:/plugins/tiddly-editor/SourceNote" } },
};

const fitSource = (area: HTMLTextAreaElement) => $tw.utils.resizeTextAreaToFit(area, "240px");

// A rename draws the note again under its new title. If the cursor belongs in the body (`toBody`), the new body
// takes over from `editor`, the old one: its cursor, and the keys it took before the page was drawn again.
let renaming: { from: string; to: string; toBody: boolean; editor?: TiptapEditor } | undefined;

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
const relinkBody = (body: JSONContent, from: string, to: string, markdown: boolean): JSONContent => {
  // A Markdown note also has "#Title" and "My%20Title".
  const linksFrom = (mark: { type: string; attrs?: Record<string, unknown> }) => {
    const href = String(mark.attrs?.href);
    return mark.type === "link" && (markdown ? targetTitle(href) : href) === from;
  };
  const renamed = (mark: NonNullable<JSONContent["marks"]>[number]) => {
    const old = String(mark.attrs?.href);
    // An address with a space came from `<…>`, which the editor writes again.
    return { ...mark, attrs: { ...mark.attrs, href: markdown ? addressFor(old, to, /\s/.test(old)) : to } };
  };
  const isLink = body.marks?.some(linksFrom);
  return {
    ...body,
    ...(body.content && { content: body.content.map((node) => relinkBody(node, from, to, markdown)) }),
    ...(isLink && {
      marks: body.marks!.map((mark) => (linksFrom(mark) ? renamed(mark) : mark)),
      text: body.text === from ? to : body.text,
    }),
  };
};

/** One card of the story, or of another list with a story view. */
interface ListItem {
  parseTreeNode: { itemTitle?: string };
  parentWidget?: ListItem & Partial<List>;
  findFirstDomNode(): HTMLElement;
  removeChildDomNodes(): void;
}

interface StoryView {
  currentTiddlerDomNode?: Element;
  insert?(item: ListItem): void;
  remove?(item: ListItem): void;
  navigateTo?(history: { title: string }): void;
  refreshStart?(...changes: unknown[]): void;
  refreshEnd?(...changes: unknown[]): void;
}

interface List {
  storyview: StoryView | null;
  history: unknown[];
  historyTitle?: string;
  refresh(changedTiddlers: Record<string, boolean>): boolean;
}

/**
 * A story view sees a rename as one note that closes and another that opens, and animates both. For the next
 * refresh of the list around `widget`, the new card takes the old card's place without that.
 */
function swapAtOnce(widget: ListItem, from: string, to: string): void {
  let item: ListItem = widget;
  while (item.parentWidget && !(item.parentWidget.storyview && item.parseTreeNode.itemTitle === from)) {
    item = item.parentWidget;
  }
  const list = item.parentWidget as (ListItem & List) | undefined;
  const view = list?.storyview;
  if (!list || !view) return;
  const oldCard = item.findFirstDomNode();
  // The browser would hold the old card or the one below it in place, and scroll as the new card goes in above.
  const river = oldCard.parentElement!;
  river.style.overflowAnchor = "none";
  const still: StoryView = {
    insert(added) {
      if (added.parseTreeNode.itemTitle !== to) return view.insert?.(added);
      // Zoomin and stacked place their cards with this class, and zoomin shows one of them.
      if (!oldCard.classList.contains("tc-storyview-zoomin-tiddler")) return;
      const card = added.findFirstDomNode();
      card.classList.add("tc-storyview-zoomin-tiddler");
      // Shown by name: zoomin animates the close of no other card.
      card.style.display = oldCard.style.display || "block";
      if (view.currentTiddlerDomNode === oldCard) view.currentTiddlerDomNode = card;
    },
    remove(removed) {
      if (removed.parseTreeNode.itemTitle !== from && view.remove) view.remove(removed);
      else removed.removeChildDomNodes();
    },
    navigateTo(history) {
      if (history.title !== to) view.navigateTo?.(history);
    },
    refreshStart: (...changes) => view.refreshStart?.(...changes),
    refreshEnd: (...changes) => view.refreshEnd?.(...changes),
  };
  // A list drawn after its history last changed would replay all of it, and end on an older note.
  list.history = $tw.wiki.getTiddlerDataCached(list.historyTitle!, []);
  list.storyview = still;
  list.refresh = (changedTiddlers) => {
    delete (list as Partial<List>).refresh;
    try {
      return list.refresh(changedTiddlers);
    } finally {
      list.storyview = view;
      // Once the new card is drawn whole, and painted.
      setTimeout(() => (river.style.overflowAnchor = ""), 100);
    }
  };
}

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
  // The type the editor was built for: Markdown and wikitext notes need different editors.
  type: unknown;
  stopCompletion: (() => void) | undefined;
  /** True while the user types in the note's plain source. */
  sourceOpen = false;
  /** Lets go of the source text box: writes what it holds back. */
  dropSource: (() => void) | undefined;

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
    this.editorText = this.noteText();
    this.type = tiddler?.fields.type;
    // A system note is a page of the app, such as Trash, which is read-only but has controls to use.
    if (readonly && !title.startsWith("$:/")) {
      container.className = READING_CLASSES;
      lockReading(container);
    }

    if (!readonly) this.stopCompletion = offerCompletion(container, readNames);

    const note = this.sourceOpen ? undefined : readRichNote(title, tiddler?.fields);
    if (!note) {
      this.addEventListeners([{ type: "tm-tiddly-source", handler: this.onSourceButton }]);
      this.setVariable("currentTiddler", title);
      this.setVariable("tiddly-text-styles", DRAWN_STYLES);
      this.setVariable("tiddly-source-mode", this.sourceOpen ? "edit" : readonly ? "readonly" : "view");
      this.makeChildWidgets([SOURCE_NOTE]);
      this.renderChildren(container, null);
      // Not on a page of the app, whose lists React draws.
      if (!title.startsWith("$:/")) drawLikeEditor(container);
      if (this.sourceOpen) container.addEventListener("keydown", this.onSourceKey);
      const area = this.sourceOpen ? container.querySelector("textarea") : null;
      if (area) {
        area.setAttribute("data-complete", "|");
        this.holdSource(area);
      }
      return;
    }

    this.root = createRoot(container);
    const editor = (
      <Editor
        tiddlerTitle={title}
        tiddler={tiddler}
        note={note}
        readonly={readonly}
        onSave={this.onSave}
        onOpenNote={this.openNote}
      />
    );
    if (renaming?.to !== title) {
      this.root.render(<PreviewHost.Provider value={this}>{editor}</PreviewHost.Provider>);
      return;
    }
    const markdown = Boolean(this.type) && this.type !== "text/vnd.tiddlywiki";
    const body = renaming.editor && relinkBody(renaming.editor.getJSON(), renaming.from, renaming.to, markdown);
    const caret = renaming.editor && caretIn(renaming.editor);
    // False when the user went from the title to the app around the wiki, or to another window.
    const takeFocus = renaming.toBody && document.hasFocus();
    drawThen(this.root, <PreviewHost.Provider value={this}>{editor}</PreviewHost.Provider>, () => {
      const target = textEditorIn(container);
      if (!target) return;
      // The new body has the source as the relinker spelled it: keep it unless more than a spelling differs.
      const read = (doc: JSONContent) =>
        JSON.stringify(doc, (key, value) => (markdown && key === "href" ? (targetTitle(value) ?? value) : value));
      if (body && read(body) !== read(target.getJSON())) target.commands.setContent(body);
      const { state, view } = target;
      if (caret !== undefined) {
        const at = state.doc.resolve(Math.min(caret, state.doc.content.size));
        view.dispatch(state.tr.setSelection(Selection.near(at)));
      }
      if (takeFocus) view.focus();
    });
  }

  /** A blank note's text is the template it was prepared with, so creating it is no outside change. */
  noteText(): string {
    const fields =
      $tw.wiki.getTiddler(this.title)?.fields ?? readUnwrittenNote($tw.wiki as UnwrittenNoteTw["wiki"], this.title);
    return String(fields?.text ?? "");
  }

  onSave = (text: string) => {
    this.editorText = text;
  };

  /** Each write costs a pass over the whole wiki, so typing in the source is held back, as in the editor. */
  holdSource(area: HTMLTextAreaElement): void {
    const { title } = this;
    const fields = $tw.wiki.getTiddler(title)?.fields;
    const unwritten = fields ? undefined : readUnwrittenNote($tw.wiki as UnwrittenNoteTw["wiki"], title);
    const held = holdText({
      title,
      type: String(fields?.type || "text/vnd.tiddlywiki"),
      unwritten,
      initial: fields || unwritten ? this.editorText : undefined,
      write: (text) => {
        if (text === this.editorText) return;
        this.onSave(text);
        saveText(title, text, false, unwritten);
      },
    });
    area.value = this.editorText;
    fitSource(area);
    area.addEventListener("input", () => {
      held.saver.schedule(area.value);
      fitSource(area);
    });
    area.addEventListener("blur", () => held.saver.flush());
    const unlisten = held.listen((element) => element === area);
    this.dropSource = () => {
      unlisten();
      held.close();
    };
  }

  openNote = (title: string) => {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: title, navigateFromTitle: this.title });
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

  onSourceKey = (event: KeyboardEvent) => {
    // An input method takes Escape to drop what it is composing.
    // WebKit reports the Escape that ends a composition with keyCode 229.
    if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    this.onSourceButton({ param: "close" });
  };

  sourceField = () => (this.sourceOpen ? this.findFirstDomNode()?.querySelector("textarea") : undefined);

  refresh(changedTiddlers: Record<string, boolean>) {
    const changedAttributes = this.computeAttributes();
    // Re-render when the text changes from outside the editor: a sync from
    // disk, or the shadow tiddler that the file on disk replaces.
    const changedOutside = changedTiddlers[this.title] && this.noteText() !== this.editorText;
    if (Object.keys(changedAttributes).length > 0 || (changedOutside && !this.showOutside())) {
      const { title } = this;
      const old = this.sourceField();
      const cursor = old && old.ownerDocument.activeElement === old ? old.selectionEnd : undefined;
      this.refreshSelf();
      // Keys typed after the box is drawn again must not go nowhere.
      if (cursor !== undefined && title === this.title) {
        const source = this.sourceField();
        source?.setSelectionRange(cursor, cursor);
        source?.focus({ preventScroll: true });
      }
      return true;
    }
    const refreshed = this.refreshChildren(changedTiddlers);
    // The box's width may have changed.
    const source = this.sourceField();
    if (source) fitSource(source);
    return refreshed;
  }

  /** False when the note needs a new editor, or none. */
  showOutside(): boolean {
    const fields = $tw.wiki.getTiddler(this.title)?.fields;
    const editor = this.root && textEditorIn(this.findFirstDomNode());
    const note = editor && fields?.type === this.type ? readRichNote(this.title, fields) : undefined;
    if (note) this.editorText = String(fields?.text ?? "");
    if (editor) editor.emit("outsideChange", note);
    return note !== undefined;
  }

  // The base destroy() calls this, then removes the container.
  onDestroy(): void {
    this.stopCompletion?.();
    this.dropSource?.();
    this.dropSource = undefined;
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
    // After a rename the card is drawn whole at once, or it changes height on screen.
    if (renaming?.to === this.title) drawThen(this.root, this.editor(), () => {});
    else this.root.render(this.editor());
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
  // $tw.rootWidget: record the visit to the new title, and close the old one.
  renamed(oldTitle: string, newTitle: string, toBody: boolean): void {
    const note = (this.domNodes[0] as Element).closest(".tc-tiddler-frame");
    renaming = { from: oldTitle, to: newTitle, toBody, editor: toBody ? textEditorIn(note) : undefined };
    const storyTitle = String(this.getVariable?.("tv-story-list") ?? "");
    const story = $tw.wiki.getTiddlerList(storyTitle);
    // The new title can have a card already, from a link to a missing note. No card takes the old one's
    // place then, and the story view closes the old card and goes to that one.
    const open = story.includes(newTitle);
    // Renames in place: navigating would move the note where the reader's settings open links.
    const inPlace = story.includes(oldTitle) && !open;
    if (inPlace) {
      swapAtOnce(this as unknown as ListItem, oldTitle, newTitle);
      const list = story.map((title) => (title === oldTitle ? newTitle : title));
      $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(storyTitle), { list }));
    }
    // Navigating would move the note to where the viewing style opens notes.
    if (inPlace) $tw.wiki.addToHistory(newTitle);
    else this.dispatchEvent({ type: "tm-navigate", navigateTo: newTitle, navigateFromTitle: oldTitle });
    this.dispatchEvent({ type: "tm-close-tiddler", tiddlerTitle: oldTitle });
    // Runs after the refresh, for a note whose body is not a text editor.
    setTimeout(() => (renaming = undefined));
    // TiddlyWiki scrolls the window, and the river scrolls itself. Waits for the old card to close.
    if (open) {
      setTimeout(() => {
        const cards = [...document.querySelectorAll<HTMLElement>(".tc-tiddler-frame")];
        cards.find((card) => card.dataset.tiddlerTitle === newTitle)?.scrollIntoView?.({ block: "nearest" });
      }, $tw.utils.getAnimationDuration());
    }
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

class TiddlyTaskLineWidget extends BaseWidget {
  root: Root | undefined;
  title = "";

  render(parent: Element, nextSibling: Element | null): void {
    this.computeAttributes();
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.title = String(this.getAttribute("tiddler") ?? "");
    this.root = createRoot(container);
    this.draw();
  }

  draw(): void {
    const fields = orgEnabled($tw.wiki) ? $tw.wiki.getTiddler(this.title)?.fields : undefined;
    this.root?.render(<TaskLine title={this.title} fields={fields ?? {}} />);
  }

  refresh(changedTiddlers: Record<string, boolean>) {
    if (Object.keys(this.computeAttributes()).length > 0) {
      this.refreshSelf();
      return true;
    }
    if (changedTiddlers[this.title]) this.draw();
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = undefined;
  }
}

exports["tiddly-task-line"] = TiddlyTaskLineWidget;
exports["tiddly-editor"] = TiddlyEditorWidget;
exports["tiddly-title-editor"] = TiddlyTitleEditorWidget;

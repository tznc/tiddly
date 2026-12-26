/**
 * `<$excalidraw tiddler=… text=…/>`: a static SVG preview of a drawing, with an Edit button
 * that opens the full-screen Excalidraw editor. The editor library loads on first render.
 */
declare const $tw: {
  browser?: boolean;
  wiki: TwWiki;
  notifier: { display(title: string): void };
  Tiddler: new (...parts: unknown[]) => unknown;
};
declare const require: (title: string) => unknown;
declare const exports: Record<string, unknown>;

import type { TwWidget, TwWidgetClass } from "../lib/tw-widget";
import { announceEditing, EDITING_OVERLAY_ATTR } from "../lib/editing-overlay";
import { browserDownload, type ExportDrawingOptions, exportDrawing } from "./drawing-export";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { createDrawingSession } from "./drawing-session";
import { takeKeyboard } from "./editor-keys";
import type * as EditorLib from "./editor-lib";
import {
  EXCALIDRAW_TYPE,
  LIBRARY_TITLE,
  linkToTitle,
  parseLibrary,
  parseScene,
  readScene,
  resolveSource,
  serializeLibrary,
} from "./excalidraw-core";

interface TwWiki {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, fallback?: string): string;
  getTiddlerList(title: string): string[];
  addTiddler(tiddler: unknown): void;
  addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  getCreationFields(): Record<string, unknown>;
  getModificationFields(): Record<string, unknown>;
}

const LIB_TITLE = "$:/plugins/tiddly-excalidraw/editor.js";
const STORY_LIST_TITLE = "$:/StoryList";
const EDITOR_ERROR_NOTIFICATION = "$:/plugins/tiddly-excalidraw/notifications/editor-error";
const SAVE_DELAY_MS = 800;

const loadLib = () => require(LIB_TITLE) as typeof EditorLib;
const isDark = (doc: Document) => doc.documentElement.classList.contains("dark");

// A drawing that was deleted while open, or a copy of one, is made again from its fields.
const writeDrawing = (fields: Record<string, unknown>) =>
  $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getCreationFields(), fields, $tw.wiki.getModificationFields()));

// The overlay outlives the widget: each autosave re-renders the transclusion that owns it.
const navigateFromOverlay = (title: string) => {
  const list = $tw.wiki.getTiddlerList(STORY_LIST_TITLE).filter((entry) => entry !== title);
  $tw.wiki.addTiddler(
    new $tw.Tiddler($tw.wiki.getTiddler(STORY_LIST_TITLE), { title: STORY_LIST_TITLE, list: [title, ...list] }),
  );
};

type SaveDrawingExport = NonNullable<ExportDrawingOptions["save"]>;

/** The app bridge's native Save dialog, or undefined in a plain browser. */
const nativeSave = (doc: Document): SaveDrawingExport | undefined => {
  const win = doc.defaultView as
    | (Window & { __TW_TAURI_BRIDGE__?: { save_drawing_export?: SaveDrawingExport } })
    | null;
  let bridge = win?.__TW_TAURI_BRIDGE__;
  try {
    bridge ??= (win?.parent as typeof win)?.__TW_TAURI_BRIDGE__;
  } catch {
    // A cross-origin parent is not the app shell.
  }
  return bridge?.save_drawing_export;
};

let closeOpenEditor: (() => void) | null = null;
/** The note whose drawing was last pressed: the focus goes back to it. */
let openedFrom: HTMLElement | null = null;

const openEditor = (doc: Document, title: string): void => {
  closeOpenEditor?.();
  const scene = readScene($tw.wiki.getTiddlerText(title, ""));
  if (!scene) return;
  const overlay = doc.createElement("div");
  overlay.className = "tiddly-excalidraw-overlay";
  doc.body.appendChild(overlay);
  // Before the editor's code loads, which takes a moment.
  const giveBackKeyboard = takeKeyboard(overlay, openedFrom);
  const session = createDrawingSession({
    title,
    read: (name) => $tw.wiki.getTiddler(name)?.fields,
    write: writeDrawing,
    load: (text) => {
      unmount();
      unmount = mount(text);
    },
    onCopy: (from, copy) => loadLib().showCopyNotice(doc, from, copy),
    delayMs: SAVE_DELAY_MS,
  });
  // The title moves with a rename, or to the copy that unsaved work went to.
  const nameOverlay = () => {
    if (overlay.getAttribute(EDITING_OVERLAY_ATTR) === session.title()) return;
    overlay.setAttribute(EDITING_OVERLAY_ATTR, session.title());
    announceEditing(doc);
  };
  const onWikiChange = (changes: Record<string, unknown>) => {
    session.sync(changes);
    nameOverlay();
  };
  window.addEventListener(SAVE_NOW_EVENT, session.flush);
  $tw.wiki.addEventListener("change", onWikiChange);
  const close = () => {
    window.removeEventListener(SAVE_NOW_EVENT, session.flush);
    session.flush();
    $tw.wiki.removeEventListener("change", onWikiChange);
    unmount();
    overlay.remove();
    giveBackKeyboard();
    announceEditing(doc);
    closeOpenEditor = null;
  };
  const mount = (text: string) =>
    loadLib().mountEditor(overlay, {
      scene: parseScene(text),
      dark: isDark(doc),
      libraryItems: parseLibrary($tw.wiki.getTiddlerText(LIBRARY_TITLE, "")),
      onChange: session.change,
      onLibraryChange: (items) => {
        const previous = $tw.wiki.getTiddlerText(LIBRARY_TITLE, "");
        const text = serializeLibrary(items, previous);
        if (text !== previous) {
          $tw.wiki.addTiddler(new $tw.Tiddler({ title: LIBRARY_TITLE, type: "application/json", text }));
        }
      },
      onExport: (format, scene) => {
        const lib = loadLib();
        void exportDrawing({
          title: session.title(),
          format,
          scene,
          renderers: {
            png: (current) => lib.renderPng(current, false),
            svg: async (current) => (await lib.renderSvg(current, false)).outerHTML,
          },
          save: nativeSave(doc),
          download: browserDownload(doc),
        }).catch((error: Error) => console.error("[tiddly-excalidraw] export failed:", error));
      },
      onOpenTiddler: (target) => {
        close();
        navigateFromOverlay(target);
      },
      onClose: close,
      onError: (error) => {
        console.error("[tiddly-excalidraw] editor failed:", error);
        close();
        $tw.notifier.display(EDITOR_ERROR_NOTIFICATION);
      },
    });
  let unmount = mount($tw.wiki.getTiddlerText(title, ""));
  closeOpenEditor = close;
  nameOverlay();
};

const BaseWidget = (require("$:/core/modules/widgets/widget.js") as { widget: TwWidgetClass }).widget;

class ExcalidrawWidget extends BaseWidget {
  private container: HTMLElement | null = null;
  private observer: MutationObserver | null = null;
  private title = "";
  private text = "";
  private follows: boolean | undefined;
  private renderToken = 0;
  // Some hosts (tiddly-editor's view) do not refresh transcluded widgets, so follow the wiki directly.
  private readonly onWikiChange = (changes: Record<string, unknown>) => {
    if (!this.container?.isConnected) return this.unsubscribe();
    if (changes[this.title]) {
      this.execute();
      this.renderPreview();
    }
  };

  private unsubscribe(): void {
    $tw.wiki.removeEventListener("change", this.onWikiChange);
  }

  execute(): void {
    this.title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
    const fields = $tw.wiki.getTiddler(this.title)?.fields;
    const live = fields?.type === EXCALIDRAW_TYPE ? String(fields.text ?? "") : null;
    const source = resolveSource(this.getAttribute("text", undefined), live, this.follows);
    this.text = source.text;
    this.follows = source.follows;
  }

  /** Only a drawing tiddler's own text is editable; other transclusions are preview-only. */
  private editable(): boolean {
    return this.follows === true && $tw.wiki.getTiddler(this.title)?.fields.type === EXCALIDRAW_TYPE;
  }

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const doc = parent.ownerDocument;
    const container = doc.createElement("div");
    container.className = "tiddly-excalidraw";
    container.addEventListener("click", (event) => {
      openedFrom = container.closest<HTMLElement>(".tc-tiddler-frame");
      this.onClick(event);
    });
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.container = container;
    this.observer = new MutationObserver(() => this.renderPreview());
    this.observer.observe(doc.documentElement, { attributes: true, attributeFilter: ["class"] });
    $tw.wiki.addEventListener("change", this.onWikiChange);
    this.renderPreview();
  }

  private renderPreview(): void {
    const container = this.container;
    if (!container) return;
    const doc = container.ownerDocument;
    const token = ++this.renderToken;
    const scene = readScene(this.text);
    const editable = scene !== null && this.editable();
    container.replaceChildren();
    if (editable) {
      const edit = doc.createElement("button");
      edit.type = "button";
      edit.className = "tiddly-excalidraw-edit";
      edit.textContent = "Edit drawing";
      container.appendChild(edit);
    }
    const empty = !scene?.elements.some((element) => !element.isDeleted);
    // A button, so that the keyboard reaches it and the rich editor leaves its press alone.
    const preview = doc.createElement(empty && editable ? "button" : "div");
    if (preview instanceof HTMLButtonElement) preview.type = "button";
    preview.className = "tiddly-excalidraw-preview";
    container.appendChild(preview);
    if (!scene) {
      preview.classList.add("tiddly-excalidraw-unreadable");
      preview.textContent = "This drawing cannot be read. Its file is unchanged.";
      return;
    }
    if (empty) {
      preview.classList.add("tiddly-excalidraw-empty");
      preview.textContent = editable ? "Empty drawing. Click to draw." : "Empty drawing";
      return;
    }
    loadLib()
      .renderSvg(scene, isDark(doc))
      .then((svg) => {
        if (token === this.renderToken) preview.replaceChildren(svg);
      })
      .catch((error: Error) => {
        if (token === this.renderToken) preview.textContent = `Could not render drawing: ${error.message}`;
      });
  }

  private onClick(event: MouseEvent): void {
    const target = event.target as Element;
    const anchor = target.closest("a");
    if (anchor) {
      const title = linkToTitle(anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href"));
      if (title) {
        event.preventDefault();
        this.dispatchEvent({ type: "tm-navigate", navigateTo: title, navigateFromTitle: this.title });
      }
      return;
    }
    const opensEditor = target.closest(".tiddly-excalidraw-edit, .tiddly-excalidraw-empty");
    if (opensEditor && this.editable()) {
      // As on a TiddlyWiki button: a block around the drawing must not open for editing too.
      event.stopPropagation();
      openEditor(target.ownerDocument, this.title);
    }
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    const changed = this.computeAttributes();
    if (Object.keys(changed).length > 0) {
      this.execute();
      this.renderPreview();
    }
    return false;
  }

  destroy(options?: unknown): void {
    this.unsubscribe();
    this.observer?.disconnect();
    this.observer = null;
    this.container = null;
    // TiddlyWiki's base destroy removes the widget's DOM nodes.
    (BaseWidget.prototype.destroy as ((options?: unknown) => void) | undefined)?.call(this, options);
  }
}

if ($tw.browser) {
  exports.excalidraw = ExcalidrawWidget as unknown as TwWidget;
}

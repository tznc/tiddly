declare const $tw: {
  browser?: boolean;
  wiki: TextWiki &
    AnnotationWiki & {
      addTiddler(tiddler: unknown): void;
      deleteTiddler(title: string): void;
      tiddlerExists(title: string): boolean;
      findDraft(title: string): string | undefined;
    };
  Tiddler: new (...fields: Record<string, unknown>[]) => unknown;
  utils: { stringifyDate(date: Date): string };
};
declare const require: TwRequire & ((title: string) => unknown);
declare const exports: Record<string, unknown>;

import { createRoot, type Root } from "react-dom/client";
import type { TwRequire } from "../lib/tw-widget";
import type { PageSelection } from "./highlights";
import {
  annotationTitle,
  type AnnotationWiki,
  appendQuote,
  literatureNoteFields,
  literatureNoteTitle,
  quoteMarkup,
  buildAnnotationFields,
  generateAnnotationId,
  listAnnotations,
  targetStateTitle,
} from "./pdf-core";
import { snapshotFields, snapshotTitle } from "./region-core";
import { findBridge, getPdfjs, loadPdfBytes, type TextWiki } from "./pdf-loader";
import { type AnnotateMode, PdfViewer } from "./viewer";

const PANE_STATE_TITLE = "$:/state/tiddly-pdf/pane";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** `<$tiddly-pdf-viewer tiddler=<<currentTiddler>>/>`: renders a PDF tiddler with pdf.js. */
class PdfViewerWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  private note = "";
  private loadDocument: (() => ReturnType<Parameters<typeof PdfViewer>[0]["loadDocument"]>) | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
    this.note = this.getAttribute("note", "");
    const container = document.createElement("div");
    container.className = "tiddly-pdf";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    const title = this.title;
    this.loadDocument = async () => {
      const pdfjs = await getPdfjs(require, $tw.wiki);
      const data = await loadPdfBytes(title, findBridge(window), $tw.wiki);
      const doc = await pdfjs.getDocument({ data }).promise;
      return { pdfjs, doc };
    };
    this.root = createRoot(container);
    this.update();
  }

  private update(): void {
    const title = this.title;
    const stateTitle = targetStateTitle(title);
    this.root?.render(
      <PdfViewer
        title={title}
        loadDocument={this.loadDocument as NonNullable<typeof this.loadDocument>}
        annotations={listAnnotations($tw.wiki, title)}
        onCreate={(selection, color, mode) => this.createAnnotation(selection, color, mode)}
        canQuote={Boolean(this.note)}
        onOpenAnnotation={(annotation) => this.dispatchEvent({ type: "tm-navigate", navigateTo: annotation })}
        target={$tw.wiki.getTiddlerText(stateTitle, "") || undefined}
        onTargetShown={() => $tw.wiki.deleteTiddler(stateTitle)}
      />,
    );
  }

  private createAnnotation(selection: PageSelection, color: string, mode: AnnotateMode): void {
    const existing = new Set(listAnnotations($tw.wiki, this.title).map((a) => a.title.split("/annotation/").pop() ?? ""));
    const now = $tw.utils.stringifyDate(new Date());
    const { snapshot: dataUrl, ...picked } = selection;
    const id = generateAnnotationId(new Date(), existing);
    const title = annotationTitle(this.title, id);
    // A region's snapshot is its own image/png tiddler, synced and stored like any image.
    if (dataUrl) $tw.wiki.addTiddler(new $tw.Tiddler(snapshotFields(title, dataUrl, now)));
    const fields = buildAnnotationFields({
      pdfTitle: this.title,
      id,
      ...picked,
      snapshot: dataUrl ? snapshotTitle(title) : undefined,
      color,
      comment: "",
      now,
    });
    $tw.wiki.addTiddler(new $tw.Tiddler(fields));
    if (mode === "comment") this.dispatchEvent({ type: "tm-navigate", navigateTo: fields.title });
    if (mode === "quote" && this.note) {
      // Quote into the note's open draft if it is being edited, else into the note itself.
      const target = $tw.wiki.findDraft(this.note) ?? this.note;
      const note = $tw.wiki.getTiddler(target);
      const text = appendQuote(String(note?.fields.text ?? ""), quoteMarkup(fields.title));
      $tw.wiki.addTiddler(new $tw.Tiddler(note?.fields ?? { title: target }, { text, modified: now }));
    }
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changed = this.computeAttributes();
    if (changed.tiddler || changed.note || changedTiddlers[this.title]) {
      this.refreshSelf();
      return true;
    }
    const stateTitle = targetStateTitle(this.title);
    const relevant = Object.keys(changedTiddlers).some(
      (t) =>
        t === stateTitle ||
        t.startsWith(`${this.title}/annotation/`) ||
        $tw.wiki.getTiddler(t)?.fields["pdf-source"] === this.title,
    );
    if (relevant) this.update();
    return false;
  }

  destroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

/**
 * `<$action-pdf-open-beside tiddler=<<currentTiddler>>/>`: opens the PDF in the side pane and its
 * literature note (created on first use) in the story river, closing the PDF's river copy.
 */
class OpenBesideWidget extends BaseWidget {
  render(parent: Element, _nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
  }

  invokeAction(): boolean {
    const pdf = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
    const note = literatureNoteTitle(pdf);
    if (!$tw.wiki.tiddlerExists(note)) {
      $tw.wiki.addTiddler(new $tw.Tiddler(literatureNoteFields(pdf, $tw.utils.stringifyDate(new Date()))));
    }
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: PANE_STATE_TITLE, text: pdf, note }));
    this.dispatchEvent({ type: "tm-close-tiddler", tiddlerTitle: pdf, param: pdf });
    this.dispatchEvent({ type: "tm-navigate", navigateTo: note });
    return true;
  }
}

if ($tw.browser) {
  exports["tiddly-pdf-viewer"] = PdfViewerWidget;
  exports["action-pdf-open-beside"] = OpenBesideWidget;
}

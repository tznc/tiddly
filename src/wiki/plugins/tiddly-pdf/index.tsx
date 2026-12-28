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
  noteQuote,
  buildAnnotationFields,
  generateAnnotationId,
  listAnnotations,
  targetStateTitle,
} from "./pdf-core";
import { snapshotFields, snapshotTitle } from "./region-core";
import { findBridge, getPdfjs, loadPdfBytes, type TextWiki } from "./pdf-loader";
import { bytesToBase64 } from "./writeback";
import { type AnnotSpec, WRITE_BACK_TITLE, WRITTEN_FIELD, writeBackMode } from "./writeback-core";
import { PDFLIB_MODULE_TITLE, writeAnnotations } from "./writeback-pdflib";
import { type AnnotateMode, PdfViewer } from "./viewer";

const PANE_STATE_TITLE = "$:/state/tiddly-pdf/pane";

/** The app's write-back commands (`lib.rs`); absent in published or browser wikis. */
type WriteBridge = {
  pdf_export_annotated?: (title: string, specs: AnnotSpec[]) => Promise<string | null>;
  pdf_sync_annotations?: (title: string, specs: AnnotSpec[], stamp: string) => Promise<void>;
};

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** `<$tiddly-pdf-viewer tiddler=<<currentTiddler>>/>`: renders a PDF tiddler with pdf.js. */
class PdfViewerWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  /** Stamps of the write-backs this viewer made, so their arrival does not reload the document. */
  private ownStamps = new Set<string>();
  private pendingStamp = "";
  private note = "";
  /** What the loaded document came from. Without its text (lazy loading), the revision shows a change. */
  private source: unknown[] = [];
  private loadDocument: (() => ReturnType<Parameters<typeof PdfViewer>[0]["loadDocument"]>) | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
    this.note = this.getAttribute("note", "");
    this.source = this.storedSource();
    const container = document.createElement("div");
    container.className = "tiddly-pdf";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    const title = this.title;
    this.loadDocument = async () => {
      const { pdfjs, worker } = await getPdfjs(require, $tw.wiki);
      const data = await loadPdfBytes(title, findBridge(window), $tw.wiki);
      const doc = await pdfjs.getDocument({ data, worker }).promise;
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
        onExport={this.exportAnnotated}
        writeBack={writeBackMode($tw.wiki.getTiddlerText(WRITE_BACK_TITLE, ""))}
        writtenStamp={this.pendingStamp || this.storedStamp()}
        onSync={this.syncAnnotations}
      />,
    );
  }

  private storedSource(): unknown[] {
    const fields = $tw.wiki.getTiddler(this.title)?.fields;
    return [fields?.text, fields?.revision];
  }

  private storedStamp(): string {
    return String($tw.wiki.getTiddler(this.title)?.fields[WRITTEN_FIELD] ?? "");
  }

  /** The stored PDF with `specs` written in by pdf-lib (wikis without the app). */
  private async writeWithPdfLib(specs: AnnotSpec[]): Promise<Uint8Array> {
    const lib = require(PDFLIB_MODULE_TITLE) as unknown as Parameters<typeof writeAnnotations>[0];
    return writeAnnotations(lib, await loadPdfBytes(this.title, undefined, $tw.wiki), specs);
  }

  private exportAnnotated = async (specs: AnnotSpec[]): Promise<void> => {
    const bridge = findBridge(window) as WriteBridge | undefined;
    if (bridge?.pdf_export_annotated) {
      await bridge.pdf_export_annotated(this.title, specs);
      return;
    }
    const bytes = await this.writeWithPdfLib(specs);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    link.download = `${this.title.replace(/\.pdf$/i, "")} (annotated).pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };

  private syncAnnotations = (specs: AnnotSpec[], stamp: string): void => {
    this.pendingStamp = stamp;
    this.ownStamps.add(stamp);
    const bridge = findBridge(window) as WriteBridge | undefined;
    const done = bridge?.pdf_sync_annotations
      ? bridge.pdf_sync_annotations(this.title, specs, stamp)
      : this.writeWithPdfLib(specs).then((bytes) => {
          const fields = $tw.wiki.getTiddler(this.title)?.fields ?? { title: this.title };
          $tw.wiki.addTiddler(new $tw.Tiddler(fields, { text: bytesToBase64(bytes), [WRITTEN_FIELD]: stamp }));
        });
    done.catch((error: unknown) => {
      this.pendingStamp = "";
      console.error("tiddly-pdf: could not write annotations into", this.title, error);
    });
  };

  private createAnnotation(selection: PageSelection, color: string, mode: AnnotateMode): void {
    const existing = new Set(
      listAnnotations($tw.wiki, this.title).map((a) => a.title.split("/annotation/").pop() ?? ""),
    );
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
      const quote = noteQuote(String(note?.fields.type ?? ""), fields);
      const text = appendQuote(String(note?.fields.text ?? ""), quote);
      $tw.wiki.addTiddler(new $tw.Tiddler(note?.fields ?? { title: target }, { text, modified: now }));
    }
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changed = this.computeAttributes();
    // A change to another field, such as the date of a save, keeps the document and the scroll position.
    const source = this.storedSource();
    const edited = source.some((value, i) => value !== this.source[i]);
    this.source = source;
    // The stored PDF changing because of this viewer's own write-back needs no reload.
    const ownWrite = edited && this.ownStamps.has(this.storedStamp());
    if (changed.tiddler || changed.note || (edited && !ownWrite)) {
      this.refreshSelf();
      return true;
    }
    const stateTitle = targetStateTitle(this.title);
    const relevant = Object.keys(changedTiddlers).some(
      (t) =>
        t === stateTitle ||
        t === this.title ||
        t === WRITE_BACK_TITLE ||
        t.startsWith(`${this.title}/annotation/`) ||
        $tw.wiki.getTiddler(t)?.fields["pdf-source"] === this.title,
    );
    if (relevant) this.update();
    return false;
  }

  // TiddlyWiki's own `destroy` removes this widget's DOM nodes (also on `refreshSelf`); this hook
  // only adds the React cleanup. Overriding `destroy` instead left an empty container per re-render.
  onDestroy(): void {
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

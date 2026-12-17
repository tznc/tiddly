declare const $tw: {
  browser?: boolean;
  wiki: TextWiki &
    AnnotationWiki & {
      addTiddler(tiddler: unknown): void;
      deleteTiddler(title: string): void;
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
  type AnnotationWiki,
  buildAnnotationFields,
  generateAnnotationId,
  listAnnotations,
  targetStateTitle,
} from "./pdf-core";
import { findBridge, getPdfjs, loadPdfBytes, type TextWiki } from "./pdf-loader";
import { PdfViewer } from "./viewer";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** `<$tiddly-pdf-viewer tiddler=<<currentTiddler>>/>`: renders a PDF tiddler with pdf.js. */
class PdfViewerWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  private loadDocument: (() => ReturnType<Parameters<typeof PdfViewer>[0]["loadDocument"]>) | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler", this.getVariable("currentTiddler"));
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
        onCreate={(selection, color, openAfter) => this.createAnnotation(selection, color, openAfter)}
        onOpenAnnotation={(annotation) => this.dispatchEvent({ type: "tm-navigate", navigateTo: annotation })}
        target={$tw.wiki.getTiddlerText(stateTitle, "") || undefined}
        onTargetShown={() => $tw.wiki.deleteTiddler(stateTitle)}
      />,
    );
  }

  private createAnnotation(selection: PageSelection, color: string, openAfter: boolean): void {
    const existing = new Set(listAnnotations($tw.wiki, this.title).map((a) => a.title.split("/annotation/").pop() ?? ""));
    const now = $tw.utils.stringifyDate(new Date());
    const fields = buildAnnotationFields({
      pdfTitle: this.title,
      id: generateAnnotationId(new Date(), existing),
      ...selection,
      color,
      comment: "",
      now,
    });
    $tw.wiki.addTiddler(new $tw.Tiddler(fields));
    if (openAfter) this.dispatchEvent({ type: "tm-navigate", navigateTo: fields.title });
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changed = this.computeAttributes();
    if (changed.tiddler || changedTiddlers[this.title]) {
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

if ($tw.browser) {
  exports["tiddly-pdf-viewer"] = PdfViewerWidget;
}

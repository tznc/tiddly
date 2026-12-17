declare const $tw: { browser?: boolean; wiki: TextWiki };
declare const require: TwRequire & ((title: string) => unknown);
declare const exports: Record<string, unknown>;

import { createRoot, type Root } from "react-dom/client";
import type { TwRequire } from "../lib/tw-widget";
import { findBridge, getPdfjs, loadPdfBytes, type TextWiki } from "./pdf-loader";
import { PdfViewer } from "./viewer";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** `<$tiddly-pdf-viewer tiddler=<<currentTiddler>>/>`: renders a PDF tiddler with pdf.js. */
class PdfViewerWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";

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
    const loadDocument = async () => {
      const pdfjs = await getPdfjs(require, $tw.wiki);
      const data = await loadPdfBytes(title, findBridge(window), $tw.wiki);
      const doc = await pdfjs.getDocument({ data }).promise;
      return { pdfjs, doc };
    };
    this.root = createRoot(container);
    this.root.render(<PdfViewer title={title} loadDocument={loadDocument} />);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changed = this.computeAttributes();
    if (changed.tiddler || changedTiddlers[this.title]) {
      this.refreshSelf();
      return true;
    }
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

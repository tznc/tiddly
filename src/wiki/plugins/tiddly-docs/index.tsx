import { createRoot, type Root } from "react-dom/client";

import type { DocRequest } from "../../../lib/api";
import { docChanged, docTitles, type DocWiki } from "./assemble";
import { withCitations, type CiteBridge } from "./citations";
import { drawPicture, requestWithDrawings } from "./drawings";
import { ExportButton } from "./export-dialog";
import { Preview } from "./preview";
import type { TwRequire } from "../lib/tw-widget";

declare const $tw: {
  browser: boolean;
  wiki: DocWiki;
};

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class DocsExportButtonWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    container.style.display = "inline-flex";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(<ExportButton title={this.getAttribute("tiddler")} />);
  }

  refresh(_changedTiddlers: Record<string, boolean>): boolean {
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

type RenderBridge = CiteBridge & {
  docs_render: (request: DocRequest, target: string) => Promise<string>;
};

const renderHtml = (request: DocRequest): Promise<string> => {
  const bridge = (window as Window & { __TW_TAURI_BRIDGE__?: Partial<RenderBridge> }).__TW_TAURI_BRIDGE__;
  if (typeof bridge?.docs_render !== "function") {
    return Promise.reject(new Error("Preview is unavailable: the docs bridge is missing."));
  }
  const docsRender = bridge.docs_render;
  return withCitations($tw.wiki, bridge, request, "html").then((cited) => docsRender(cited, "html"));
};

/** `<$tiddly-docs-preview tiddler=…/>`: live Weavon preview of a tiddler and its transclusions. */
class DocsPreviewWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  private deps: string[] = [];
  private drawn = 0;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler");
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    void this.draw();
  }

  private async draw(): Promise<void> {
    this.deps = docTitles($tw.wiki, this.title);
    const latest = ++this.drawn;
    let request: DocRequest | null = null;
    let error: string | null = null;
    try {
      request = await requestWithDrawings($tw.wiki, this.title, drawPicture);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    // A later change may already be on screen.
    if (latest !== this.drawn) return;
    this.root?.render(<Preview request={request} error={error} renderHtml={renderHtml} />);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    // Only the tiddlers this document transcludes matter; wikitext macros elsewhere
    // are picked up on the next change to one of them.
    if (docChanged($tw.wiki, this.deps, changedTiddlers)) void this.draw();
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-docs-preview"] = DocsPreviewWidget;
  exports["tiddly-docs-export-button"] = DocsExportButtonWidget;
}

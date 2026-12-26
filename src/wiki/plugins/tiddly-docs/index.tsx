import { createRoot, type Root } from "react-dom/client";

import type { DocRequest } from "../../../lib/api";
import { buildDocRequest, docTitles, type DocWiki } from "./assemble";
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

type RenderBridge = {
  docs_render: (request: DocRequest, target: string) => Promise<string>;
};

const renderHtml = (request: DocRequest): Promise<string> => {
  const bridge = (window as Window & { __TW_TAURI_BRIDGE__?: Partial<RenderBridge> }).__TW_TAURI_BRIDGE__;
  if (typeof bridge?.docs_render !== "function") {
    return Promise.reject(new Error("Preview is unavailable: the docs bridge is missing."));
  }
  return bridge.docs_render(request, "html");
};

/** `<$tiddly-docs-preview tiddler=…/>`: live Weavon preview of a tiddler and its transclusions. */
class DocsPreviewWidget extends BaseWidget {
  private root: Root | null = null;
  private title = "";
  private deps: string[] = [];

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.title = this.getAttribute("tiddler");
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.draw();
  }

  private draw(): void {
    this.deps = docTitles($tw.wiki, this.title);
    let request: DocRequest | null = null;
    let error: string | null = null;
    try {
      request = buildDocRequest($tw.wiki, this.title);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    this.root?.render(<Preview request={request} error={error} renderHtml={renderHtml} />);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    // Only the tiddlers this document transcludes matter; wikitext macros elsewhere
    // are picked up on the next change to one of them.
    // A picture gets its data after the first draw asks for it.
    const picture = (title: string) => String($tw.wiki.getTiddler(title)?.fields.type).startsWith("image/");
    if (Object.keys(changedTiddlers).some((title) => this.deps.includes(title) || picture(title))) this.draw();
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

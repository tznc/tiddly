declare const $tw: { browser?: boolean };
declare const require: TwRequire;
declare const exports: Record<string, unknown>;
/** The bundle of `page-entry.ts`, which the wiki build puts here. */
declare const TIDDLY_PAGE_SCRIPT: string;

import { createRoot, type Root } from "react-dom/client";
import { installLinkClicks } from "../lib/link-clicks";
import type { TwRequire } from "../lib/tw-widget";
import { findBridge } from "../tiddly-pdf/pdf-loader";
import { openBrowser, readBrowser } from "./browser-state";
import { parseRef } from "./page-ref";
import { BrowserPane } from "./pane";
import { installShare } from "./share";
import type { BrowserBridge } from "./use-native-view";

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

/** The app's page view. Undefined on tiddly.app and in a published wiki, which have none. */
const nativeBridge = (): BrowserBridge | undefined => {
  const bridge = findBridge(window) as unknown as (Partial<BrowserBridge> & { has_browser?: boolean }) | undefined;
  return bridge?.has_browser ? (bridge as BrowserBridge) : undefined;
};

/** `<$tiddly-browser-pane/>`: the web page beside the story river. */
class BrowserPaneWidget extends BaseWidget {
  private root: Root | null = null;
  private version = 0;
  private bridge = nativeBridge();

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    container.className = "tiddly-browser-pane";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.update();
  }

  private update(): void {
    const state = readBrowser();
    if (!state) return;
    this.root?.render(
      <BrowserPane
        bridge={this.bridge}
        script={TIDDLY_PAGE_SCRIPT}
        state={state}
        wikiVersion={this.version}
        onOpenNote={(title) => this.dispatchEvent({ type: "tm-navigate", navigateTo: title })}
      />,
    );
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    if (Object.keys(changedTiddlers).some((title) => !/^\$:\/(temp|state\/popup)\//.test(title))) {
      this.version++;
      this.update();
    }
    return false;
  }

  onDestroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw.browser) {
  exports["tiddly-browser-pane"] = BrowserPaneWidget;
  // A reference in a note opens at its place in the pane. Without the app, the link opens as any other.
  installLinkClicks(
    document,
    (href, event) => !(event.metaKey || event.ctrlKey || event.shiftKey) && Boolean(parseRef(href) && nativeBridge()),
    openBrowser,
    true,
  );
  installShare();
}

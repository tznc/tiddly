/** Built to `$:/plugins/tiddly-workshop/workshop.js` (module-type: widget). */
import { createRoot, type Root } from "react-dom/client";
import type { TwRequire, TwWidgetClass } from "../lib/tw-widget";
import { DRAFT_PREFIX, packTitleOf } from "./drafts";
import { WorkshopPage, type WorkshopWiki, wikiStore } from "./page";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: unknown;
  syncer?: { syncFromServer?: () => void; syncadaptor?: { isLoading?: () => boolean } };
};

const Widget = (require("$:/core/modules/widgets/widget.js") as { widget: TwWidgetClass }).widget;

class WorkshopWidget extends Widget {
  root: Root | null = null;

  render(parent: Element, nextSibling: Element | null) {
    this.parentDomNode = parent;
    const node = document.createElement("div");
    parent.insertBefore(node, nextSibling);
    this.domNodes.push(node);
    this.root = createRoot(node);
    this.paint();
  }

  paint() {
    const { wiki } = this as unknown as { wiki: WorkshopWiki };
    const store = wikiStore(
      wiki,
      window.parent as Parameters<typeof wikiStore>[1],
      () => $tw.syncer?.syncFromServer?.(),
      () => $tw.syncer?.syncadaptor?.isLoading?.() ?? false,
    );
    this.root?.render(<WorkshopPage store={store} />);
  }

  refresh(changes: Record<string, boolean>) {
    // The list follows drafts and plugins that arrive by sync or import.
    if (Object.keys(changes).some((title) => title.startsWith(DRAFT_PREFIX) || title.startsWith(packTitleOf("")))) {
      this.paint();
    }
    return false;
  }

  onDestroy() {
    this.root?.unmount();
    this.root = null;
  }
}

if ($tw?.browser) exports["tiddly-workshop"] = WorkshopWidget;

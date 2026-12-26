/** Built to `$:/plugins/tiddly-workshop/workshop.js` (module-type: widget). */
import { createRoot, type Root } from "react-dom/client";
import type { TwRequire, TwWidgetClass } from "../lib/tw-widget";
import { DRAFT_PREFIX, packTitleOf } from "./drafts";
import { takeDeleted, turnedOnSlug, WorkshopPage, type WorkshopWiki, wikiStore } from "./page";
import { WORKSHOP_VIEW_TITLE } from "./shared";

declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: unknown;
  hooks?: { addHook: (name: string, hook: () => void) => void };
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

// The wiki reloads when a plugin is turned on, or a running one is deleted. This comes back to the workshop.
const isDeleted = $tw?.browser ? takeDeleted() : false;
const turnedOn = $tw?.browser ? turnedOnSlug() : null;
const { __TIDDLY_BOOT_PLUGINS__: running } = (turnedOn ? window.parent : {}) as {
  __TIDDLY_BOOT_PLUGINS__?: { title?: string }[];
};
if (isDeleted || (turnedOn && running?.some(({ title }) => title === packTitleOf(turnedOn)))) {
  let isOpened = false;
  $tw.hooks?.addHook("th-page-refreshed", () => {
    if (isOpened) return;
    isOpened = true;
    window.dispatchEvent(
      new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title: WORKSHOP_VIEW_TITLE } }),
    );
  });
}

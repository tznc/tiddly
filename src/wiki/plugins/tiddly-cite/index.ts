/**
 * `<$tiddly-cite source="[@key]" items="[...]"/>`: shows the citation text, then replaces it
 * with the formatted citation from `cite_render` (Weavon, in Rust). All citations of one
 * tiddler share one call. Without the Tauri bridge (published wikis) the source text stays.
 */
import type { CiteItem, TauriBridge } from "../../bridge";
import type { TwRequire } from "../lib/tw-widget";
import { createCiteQueue } from "./render-queue";

/** Text of a `.csl` file path; empty means Weavon's built-in author-date style. */
const STYLE_CONFIG = "$:/config/tiddly-cite/style-path";

type CiteBridge = Pick<TauriBridge, "cite_render">;

declare const $tw: { browser: boolean };
declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const window: Window &
  typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<CiteBridge> };

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

const queues = new Map<string, ReturnType<typeof createCiteQueue>>();

const queueFor = (api: CiteBridge, style: string) => {
  let queue = queues.get(style);
  if (!queue) {
    queue = createCiteQueue((groups) =>
      api.cite_render(groups, style || undefined),
    );
    queues.set(style, queue);
  }
  return queue;
};

class CiteWidget extends BaseWidget {
  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const source = this.getAttribute("source", "");
    const span = document.createElement("span");
    span.className = "tiddly-cite";
    span.textContent = source;
    parent.insertBefore(span, nextSibling);
    this.domNodes.push(span);

    const api = window.__TW_TAURI_BRIDGE__;
    let items: CiteItem[];
    try {
      items = JSON.parse(this.getAttribute("items", "[]")) as CiteItem[];
    } catch {
      return;
    }
    if (!api?.cite_render || items.length === 0) return;
    const wiki = this.wiki as {
      getTiddlerText(title: string, fallback?: string): string;
    };
    const style = wiki.getTiddlerText(STYLE_CONFIG, "").trim();
    queueFor(api as CiteBridge, style)
      .request(this.getVariable("currentTiddler"), items)
      .then(({ html, missing }) => {
        if (missing.length > 0) {
          span.classList.add("tiddly-cite-missing");
          span.title = `Not in your library: ${missing.join(", ")}`;
          // A bare @word that is not a citation key stays plain text.
          if (items.length === 1 && items[0].authorInText) return;
        }
        // Weavon's HTML writer escapes library text, so its output is safe to insert.
        span.innerHTML = html;
      })
      .catch((error: unknown) => {
        span.classList.add("tiddly-cite-error");
        span.title = String(error);
      });
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changedAttributes = this.computeAttributes();
    if (
      changedTiddlers[STYLE_CONFIG] ||
      changedAttributes.source ||
      changedAttributes.items
    ) {
      this.refreshSelf();
      return true;
    }
    return false;
  }
}

if ($tw.browser) {
  exports["tiddly-cite"] = CiteWidget;
}

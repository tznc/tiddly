/**
 * `<$tiddly-cite source="[@key]" items="[...]"/>`: shows the citation text, then replaces it
 * with the formatted citation from `cite_render` (Weavon, in Rust). All citations of one
 * tiddler share one call. Without the Tauri bridge (published wikis) a plain `[@key]` shows the
 * reference tiddler's cached in-text citation; anything else keeps its source text.
 */
import type { CiteItem, TauriBridge } from "../../bridge";
import type { TwRequire } from "../lib/tw-widget";
import { citeBridge } from "./bridge";
import { LIBRARY_STATE, STYLE_CONFIG } from "./config";
import { cachedIntext, savedReferences } from "./references";
import { createCiteQueue } from "./render-queue";
import { safeCiteHtml } from "./safe-html";

type CiteBridge = Pick<TauriBridge, "cite_render">;

declare const $tw: { browser: boolean };
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

const queues = new Map<string, ReturnType<typeof createCiteQueue>>();

type FieldReader = (title: string, field: string) => string | undefined;

const queueFor = (api: CiteBridge, style: string, field: FieldReader) => {
  let queue = queues.get(style);
  if (!queue) {
    queue = createCiteQueue((groups) => {
      const keys = groups.flat().map((item) => item.key);
      const saved = savedReferences(keys, (title) => field(title, "cite-csl"));
      return api.cite_render(groups, style || undefined, saved);
    });
    queues.set(style, queue);
  }
  return queue;
};

class CiteWidget extends BaseWidget {
  private span?: HTMLSpanElement;
  private latest?: object;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const source = this.getAttribute("source", "");
    const span = this.document.createElement("span");
    span.className = "tiddly-cite";
    span.textContent = source;
    // Exports read the items and the source here (tiddly-docs/citations.ts): the text can be a cached one.
    span.setAttribute("data-source", source);
    span.setAttribute("data-items", this.getAttribute("items", "[]"));
    parent.insertBefore(span, nextSibling);
    this.domNodes.push(span);
    this.span = span;
    this.format(span, source);
  }

  /** Fills the span, or fills it again in place: its old text stays until the new one arrives. */
  private format(span: HTMLSpanElement, source: string): void {
    const api = citeBridge();
    let items: CiteItem[];
    try {
      items = JSON.parse(this.getAttribute("items", "[]")) as CiteItem[];
    } catch {
      return;
    }
    const wiki = this.wiki as {
      getTiddlerText(title: string, fallback?: string): string;
      getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    };
    if (!api?.cite_render || this.document.isTiddlyWikiFakeDom) {
      const cached = cachedIntext(
        items,
        (title) => wiki.getTiddler(title)?.fields["cite-intext"] as string | undefined,
      );
      if (cached) span.textContent = cached;
      return;
    }
    if (items.length === 0) return;
    const style = wiki.getTiddlerText(STYLE_CONFIG, "").trim();
    const field: FieldReader = (title, name) => wiki.getTiddler(title)?.fields[name] as string | undefined;
    const run = {};
    this.latest = run;
    queueFor(api as CiteBridge, style, field)
      .request(this.getVariable("currentTiddler"), items)
      .then(({ html, missing, warning }) => {
        if (this.latest !== run) return;
        span.className = "tiddly-cite";
        span.removeAttribute("title");
        const reasons: string[] = [];
        if (missing.length > 0) {
          span.classList.add("tiddly-cite-missing");
          reasons.push(`Not in your library: ${missing.join(", ")}`);
          // A bare @word that is not a citation key stays plain text.
          if (items.length === 1 && items[0].authorInText) {
            span.title = reasons[0];
            span.textContent = source;
            return;
          }
        }
        if (warning) {
          span.classList.add("tiddly-cite-saved");
          reasons.push(warning);
        }
        if (reasons.length > 0) span.title = reasons.join("\n");
        span.replaceChildren(...safeCiteHtml(html));
      })
      .catch((error: unknown) => {
        if (this.latest !== run) return;
        span.classList.add("tiddly-cite-error");
        span.title = String(error);
      });
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changedAttributes = this.computeAttributes();
    if (changedTiddlers[STYLE_CONFIG] || changedAttributes.source || changedAttributes.items) {
      this.refreshSelf();
      return true;
    }
    if (changedTiddlers[LIBRARY_STATE] && this.span) {
      this.format(this.span, this.getAttribute("source", ""));
      return true;
    }
    return false;
  }
}

if ($tw.browser) {
  exports["tiddly-cite"] = CiteWidget;
}

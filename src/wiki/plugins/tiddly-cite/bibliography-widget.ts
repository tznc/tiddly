/**
 * `<$tiddly-bibliography filter="..."/>` (and the `<<bibliography>>` procedure): the reference list
 * of the current tiddler, or of the tiddlers a filter selects, formatted by `cite_render`. Without
 * the Tauri bridge it shows the cached entries of the `@key` tiddlers. `entry="@key"` shows the
 * cached entry of one reference tiddler (the Source panel).
 * Built to `$:/plugins/tiddly-cite/bibliography.js` (module-type: widget).
 */
import type { TwRequire } from "../lib/tw-widget";
import { bibliographyGroups, cachedEntries } from "./bibliography";
import { savedReferences } from "./references";
import { citeBridge } from "./bridge";
import { safeCiteHtml } from "./safe-html";
import { LIBRARY_STATE, STYLE_CONFIG } from "./config";

declare const $tw: { browser: boolean };
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

interface TwWiki {
  filterTiddlers(filter: string, widget?: unknown): string[];
  getTiddlerText(title: string, fallback?: string): string | null;
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
}

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class BibliographyWidget extends BaseWidget {
  private titles: string[] = [];
  private container!: HTMLElement;
  private latest?: object;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    this.container = this.document.createElement("div");
    this.container.className = "tiddly-bibliography";
    parent.insertBefore(this.container, nextSibling);
    this.domNodes.push(this.container);
    this.update();
  }

  /** Fills the list. The old entries stay until the new ones are ready, so the page does not jump. */
  private update(): void {
    const wiki = this.wiki as TwWiki;
    const page = this.document;
    const run = {};
    this.latest = run;
    const show = (entries: string[]) => {
      if (this.latest !== run) return;
      const nodes = entries.map((html) => {
        const entry = page.createElement("div");
        entry.className = "tiddly-bibliography-entry";
        for (const node of safeCiteHtml(html, page)) entry.appendChild(node);
        return entry;
      });
      // TiddlyWiki's fake DOM has no `replaceChildren`, and renders only once, into an empty container.
      if (page.isTiddlyWikiFakeDom) for (const node of nodes) this.container.appendChild(node);
      else this.container.replaceChildren(...nodes);
    };
    const cached = (title: string) => wiki.getTiddler(title)?.fields["cite-entry"] as string | undefined;

    const reference = this.getAttribute("entry", "");
    if (reference) {
      this.titles = [reference];
      this.container.setAttribute("data-groups", JSON.stringify([[{ key: reference.replace(/^@/, "") }]]));
      const html = cached(reference);
      show(html ? [html] : []);
      return;
    }
    const filter = this.getAttribute("filter", "");
    this.titles = filter ? wiki.filterTiddlers(filter, this) : [this.getVariable("currentTiddler")];
    const groups = bibliographyGroups(this.titles.map((title) => wiki.getTiddlerText(title, "") ?? ""));
    // Exports read a filtered list here (tiddly-docs/citations.ts).
    if (filter) this.container.setAttribute("data-groups", JSON.stringify(groups));
    if (groups.length === 0) {
      show([]);
      return;
    }

    const showCached = () => {
      const keys = groups.flat().map((item) => item.key);
      show(cachedEntries(keys, (title, name) => wiki.getTiddler(title)?.fields[name] as string | undefined));
    };
    const api = citeBridge();
    if (!api?.cite_render || this.document.isTiddlyWikiFakeDom) {
      showCached();
      return;
    }
    const style = (wiki.getTiddlerText(STYLE_CONFIG, "") ?? "").trim();
    api
      .cite_render(
        groups,
        style || undefined,
        savedReferences(
          groups.flat().map((item) => item.key),
          (title) => wiki.getTiddler(title)?.fields["cite-csl"] as string | undefined,
        ),
      )
      .then(({ bibliography }) => show(bibliography.map((entry) => entry.html)))
      .catch(showCached);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changedAttributes = this.computeAttributes();
    if (
      changedAttributes.filter ||
      changedAttributes.entry ||
      changedTiddlers[STYLE_CONFIG] ||
      changedTiddlers[LIBRARY_STATE] ||
      this.titles.some((title) => changedTiddlers[title])
    ) {
      this.update();
      return true;
    }
    return false;
  }
}

if ($tw.browser) {
  exports["tiddly-bibliography"] = BibliographyWidget;
}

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
import { STYLE_CONFIG } from "./config";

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
  declare document: Document & { isTiddlyWikiFakeDom?: boolean };
  private titles: string[] = [];

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const wiki = this.wiki as TwWiki;
    const container = this.document.createElement("div");
    container.className = "tiddly-bibliography";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);

    const show = (entries: string[]) =>
      container.replaceChildren(
        ...entries.map((html) => {
          const entry = document.createElement("div");
          entry.className = "tiddly-bibliography-entry";
          entry.append(...safeCiteHtml(html));
          return entry;
        }),
      );
    const cached = (title: string) => wiki.getTiddler(title)?.fields["cite-entry"] as string | undefined;

    const reference = this.getAttribute("entry", "");
    if (reference) {
      this.titles = [reference];
      if (this.document.isTiddlyWikiFakeDom) {
        container.setAttribute("data-groups", JSON.stringify([[{ key: reference.replace(/^@/, "") }]]));
        return;
      }
      const html = cached(reference);
      if (html) show([html]);
      return;
    }
    const filter = this.getAttribute("filter", "");
    this.titles = filter ? wiki.filterTiddlers(filter, this) : [this.getVariable("currentTiddler")];
    const groups = bibliographyGroups(this.titles.map((title) => wiki.getTiddlerText(title, "") ?? ""));
    // Exports read a filtered list here (tiddly-docs/citations.ts).
    if (filter) container.setAttribute("data-groups", JSON.stringify(groups));
    if (groups.length === 0 || this.document.isTiddlyWikiFakeDom) return;

    const showCached = () => {
      const keys = groups.flat().map((item) => item.key);
      show(cachedEntries(keys, (title, name) => wiki.getTiddler(title)?.fields[name] as string | undefined));
    };
    const api = citeBridge();
    if (!api?.cite_render) {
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
      this.titles.some((title) => changedTiddlers[title])
    ) {
      this.refreshSelf();
      return true;
    }
    return false;
  }
}

if ($tw.browser) {
  exports["tiddly-bibliography"] = BibliographyWidget;
}

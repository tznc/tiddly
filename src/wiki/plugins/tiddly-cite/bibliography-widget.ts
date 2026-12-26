/**
 * `<$tiddly-bibliography filter="..."/>` (and the `<<bibliography>>` procedure): the reference list
 * of the current tiddler, or of the tiddlers a filter selects, formatted by `cite_render`. Without
 * the Tauri bridge it shows the cached entries of the `@key` tiddlers, parsed as wikitext so
 * TiddlyWiki drops unsafe HTML.
 * Built to `$:/plugins/tiddly-cite/bibliography.js` (module-type: widget).
 */
import type { TwRequire } from "../lib/tw-widget";
import { bibliographyGroups, cachedEntries } from "./bibliography";
import { savedReferences } from "./references";
import { citeBridge } from "./bridge";
import { LIBRARY_STATE, STYLE_CONFIG } from "./config";

declare const $tw: { browser: boolean };
declare const require: TwRequire;
declare const exports: Record<string, unknown>;

interface TwWiki {
  filterTiddlers(filter: string, widget?: unknown): string[];
  getTiddlerText(title: string, fallback?: string): string | null;
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  parseText(type: string, text: string): { tree: unknown[] };
}

const BaseWidget = require("$:/core/modules/widgets/widget.js").widget;

class BibliographyWidget extends BaseWidget {
  declare makeChildWidgets: (parseTreeNodes: unknown[]) => void;
  declare renderChildren: (parent: Element, nextSibling: Element | null) => void;
  private titles: string[] = [];
  private reload?: () => Promise<void>;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const wiki = this.wiki as TwWiki;
    const container = document.createElement("div");
    container.className = "tiddly-bibliography";
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);

    const filter = this.getAttribute("filter", "");
    this.titles = filter ? wiki.filterTiddlers(filter, this) : [this.getVariable("currentTiddler")];
    const groups = bibliographyGroups(this.titles.map((title) => wiki.getTiddlerText(title, "") ?? ""));
    if (groups.length === 0) return;

    const showCached = () => {
      const keys = groups.flat().map((item) => item.key);
      const entries = cachedEntries(keys, (title, name) => wiki.getTiddler(title)?.fields[name] as string | undefined);
      const text = entries.map((entry) => `<div class="tiddly-bibliography-entry">${entry}</div>`).join("\n");
      this.makeChildWidgets(wiki.parseText("text/vnd.tiddlywiki", text).tree);
      this.renderChildren(container, null);
    };
    const api = citeBridge();
    if (!api?.cite_render) {
      showCached();
      return;
    }
    const style = (wiki.getTiddlerText(STYLE_CONFIG, "") ?? "").trim();
    this.reload = () =>
      api.cite_render!(
        groups,
        style || undefined,
        savedReferences(
          groups.flat().map((item) => item.key),
          (title) => wiki.getTiddler(title)?.fields["cite-csl"] as string | undefined,
        ),
      ).then(({ bibliography }) => {
        // Weavon's HTML writer escapes library text, so its output is safe to insert.
        container.innerHTML = bibliography
          .map((entry) => `<div class="tiddly-bibliography-entry">${entry.html}</div>`)
          .join("");
      });
    this.reload().catch(showCached);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const changedAttributes = this.computeAttributes();
    if (
      changedAttributes.filter ||
      changedTiddlers[STYLE_CONFIG] ||
      this.titles.some((title) => changedTiddlers[title])
    ) {
      this.refreshSelf();
      return true;
    }
    // In place: a list that empties while it loads would move the page on each window focus.
    if (changedTiddlers[LIBRARY_STATE]) void this.reload?.().catch(() => undefined);
    return false;
  }
}

if ($tw.browser) {
  exports["tiddly-bibliography"] = BibliographyWidget;
}

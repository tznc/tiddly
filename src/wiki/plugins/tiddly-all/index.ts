/**
 * All view widgets and navigation hooks for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-all/all.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  syncer?: {
    tiddlerInfo?: Record<string, unknown>;
  };
  hooks?: {
    addHook: (
      name: string,
      fn: (event: Record<string, unknown>) => Record<string, unknown>
    ) => void;
  };
  wiki?: {
    addTiddler(tiddler: unknown): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    getTiddlerList(title: string, field?: string): string[];
    filterTiddlers(filter: string): string[];
  };
};

import { createdOrModifiedKey, isProtectedTitle } from "../shared-utils";

export const ALL_VIEW_TITLE = "$:/plugins/tiddly-all/ui/AllView" as const;

const ALL_PAGE_SIZE = 25;
const ALL_PAGE_STATE_TITLE = "$:/state/tiddly-all/page";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  addTiddler(tiddler: unknown): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  getTiddlerList(title: string, field?: string): string[];
};

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  refreshChildren(changedTiddlers: Record<string, boolean>): boolean;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  wiki: Wiki;
}

interface AllManager extends WidgetInstance {}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

function removeTitleFromStoryList(
  wiki: Wiki,
  storyTitle: string,
  title: string
): void {
  const storyList = wiki.getTiddlerList(storyTitle);
  const next: string[] = [];
  let changed = false;
  for (const t of storyList) {
    if (t === title) {
      changed = true;
      continue;
    }
    next.push(t);
  }
  if (!changed) return;
  const storyTiddler = wiki.getTiddler(storyTitle);
  wiki.addTiddler(
    new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next })
  );
}

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function dedupeTitles(titles: string[]): string[] {
  return [...new Set(titles)];
}

function listRecentCreatedTitles(wiki: Wiki): string[] {
  const liveTitles = wiki.filterTiddlers(
    "[all[tiddlers]!is[system]!has[draft.of]sort[title]]"
  );
  const syncerTitles = Object.keys($tw.syncer?.tiddlerInfo ?? {});
  const allTitles = dedupeTitles([...liveTitles, ...syncerTitles]);
  return allTitles
    .filter((title) => !isProtectedTitle(title))
    .sort((a, b) => {
      const af = wiki.getTiddler(a)?.fields ?? {};
      const bf = wiki.getTiddler(b)?.fields ?? {};
      return (
        createdOrModifiedKey(bf).localeCompare(createdOrModifiedKey(af)) ||
        a.localeCompare(b)
      );
    });
}

function AllManagerWidget(
  this: AllManager,
  parseTreeNode: unknown,
  options: unknown
) {
  this.initialise(parseTreeNode, options);
}
AllManagerWidget.prototype = new Widget(undefined, undefined);

AllManagerWidget.prototype.render = function (
  this: AllManager,
  parent,
  nextSibling
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-all-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderList(container);
};

AllManagerWidget.prototype.execute = function () {};

AllManagerWidget.prototype.refresh = function (
  this: AllManager,
  changedTiddlers: Record<string, boolean>
) {
  const significant = Object.keys(changedTiddlers).some(
    (title) => !title.startsWith("$:/temp/")
  );
  if (significant) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (container) {
      container.replaceChildren();
      this.renderList(container);
    }
  }
  return false;
};

AllManagerWidget.prototype.renderList = function (
  this: AllManager,
  container: HTMLElement
) {
  const wiki = this.wiki;
  const titles = listRecentCreatedTitles(wiki);
  const totalPages = Math.max(1, Math.ceil(titles.length / ALL_PAGE_SIZE));
  const currentRaw = Number.parseInt(
    wiki.getTiddlerText(ALL_PAGE_STATE_TITLE, "1"),
    10
  );
  const currentPage = Number.isFinite(currentRaw)
    ? Math.min(Math.max(currentRaw, 1), totalPages)
    : 1;
  const start = (currentPage - 1) * ALL_PAGE_SIZE;
  const pageTitles = titles.slice(start, start + ALL_PAGE_SIZE);
  const desiredStory = dedupeTitles([...pageTitles, ALL_VIEW_TITLE]);
  const currentStory = wiki.getTiddlerList("$:/StoryList");
  if (!sameList(currentStory, desiredStory)) {
    const storyTiddler = wiki.getTiddler("$:/StoryList");
    wiki.addTiddler(
      new $tw.Tiddler({ title: "$:/StoryList" }, storyTiddler, {
        list: desiredStory,
      })
    );
  }
  const titleEl = document.createElement("p");
  titleEl.textContent = `Showing ${pageTitles.length} of ${titles.length} notes`;
  titleEl.style.cssText = "margin:0 0 12px;color:#38362f;";
  container.appendChild(titleEl);

  const pager = document.createElement("div");
  pager.style.cssText =
    "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
  const mkBtn = (label: string, targetPage: number, disabled: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = "tc-btn";
    b.disabled = disabled;
    b.onclick = () => {
      wiki.addTiddler(
        new $tw.Tiddler({
          title: ALL_PAGE_STATE_TITLE,
          text: String(targetPage),
        })
      );
      container.replaceChildren();
      this.renderList(container);
    };
    return b;
  };
  pager.appendChild(mkBtn("Prev", currentPage - 1, currentPage <= 1));
  const pageText = document.createElement("span");
  pageText.textContent = `Page ${currentPage} / ${totalPages}`;
  pager.appendChild(pageText);
  pager.appendChild(mkBtn("Next", currentPage + 1, currentPage >= totalPages));
  container.appendChild(pager);
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-all-manager"] = AllManagerWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", ALL_VIEW_TITLE);
      return event;
    });
  }
}

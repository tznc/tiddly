/**
 * Journal river pager (DOM widget). Lives in the shell bundle so it registers
 * with the same module as <$tiddly-header/> — before PageTemplate renders.
 */
// @ts-nocheck — TW widget prototype inheritance

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const $tw: {
  Tiddler: new (...args: unknown[]) => unknown;
  utils: { formatDateString(date: Date, template: string): string };
};

import { listJournalTitles } from "./journal-list";

const Widget = require("$:/core/modules/widgets/widget.js").widget;

const JOURNAL_PAGE_SIZE = 25;
const JOURNAL_PAGE_STATE_TITLE = "$:/state/tiddly-ui/journal/page";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  addTiddler(tiddler: unknown): void;
  filterTiddlers(filter: string): string[];
};

interface JournalManagerInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  wiki: Wiki;
}

function JournalManagerWidget(this: JournalManagerInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
JournalManagerWidget.prototype = new Widget(undefined, undefined);

JournalManagerWidget.prototype.render = function (
  this: JournalManagerInstance,
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-journal-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderList(container);
};

JournalManagerWidget.prototype.execute = function () {};

JournalManagerWidget.prototype.refresh = function (
  this: JournalManagerInstance,
  changedTiddlers: Record<string, boolean>,
) {
  const significant = Object.keys(changedTiddlers).some((title) => !title.startsWith("$:/temp/"));
  if (significant) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (container) {
      container.replaceChildren();
      this.renderList(container);
    }
  }
  return false;
};

JournalManagerWidget.prototype.renderList = function (this: JournalManagerInstance, container: HTMLElement) {
  const wiki = this.wiki;
  const titles = listJournalTitles(wiki, $tw.utils.formatDateString.bind($tw.utils));
  const totalPages = Math.max(1, Math.ceil(titles.length / JOURNAL_PAGE_SIZE));
  const currentRaw = Number.parseInt(wiki.getTiddlerText(JOURNAL_PAGE_STATE_TITLE, "1"), 10);
  const currentPage = Number.isFinite(currentRaw) ? Math.min(Math.max(currentRaw, 1), totalPages) : 1;
  const start = (currentPage - 1) * JOURNAL_PAGE_SIZE;
  const pageTitles = titles.slice(start, start + JOURNAL_PAGE_SIZE);
  const storyTiddler = wiki.getTiddler("$:/StoryList");
  wiki.addTiddler(new $tw.Tiddler({ title: "$:/StoryList" }, storyTiddler, { list: [...pageTitles] }));
  for (const title of pageTitles) {
    wiki.addTiddler(new $tw.Tiddler({ title: `$:/state/folded/${title}`, text: "yes" }));
  }

  const titleEl = document.createElement("p");
  titleEl.textContent = `Showing ${pageTitles.length} of ${titles.length} journal entries`;
  titleEl.style.cssText = "margin:0 0 12px;color:var(--foreground);";
  container.appendChild(titleEl);

  const pager = document.createElement("div");
  pager.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
  const mkBtn = (label: string, targetPage: number, disabled: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = "tc-btn";
    b.disabled = disabled;
    b.onclick = () => {
      wiki.addTiddler(new $tw.Tiddler({ title: JOURNAL_PAGE_STATE_TITLE, text: String(targetPage) }));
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

export { JournalManagerWidget };

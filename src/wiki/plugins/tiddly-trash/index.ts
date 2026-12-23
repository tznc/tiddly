/**
 * Trash action widgets + trash manager UI for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-trash/trash.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  utils: {
    each<T>(
      collection: Record<string, T> | T[] | null | undefined,
      callback: (value: T, key: string | number) => void,
    ): void;
    stringifyDate(value: Date): string;
    stringifyList(values: string[]): string;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

import {
  TRASH_STORE_TITLE,
  type TrashStoreV1,
  listTrashedTitles,
  parseStore,
  removeTitles,
  serializeStore,
  TRASH_VIEW_TITLE,
  uniqueRestoreTitle,
  upsertItem,
} from "./trash-core";
import { createdOrModifiedKey, isProtectedTitle } from "../shared-utils";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  tiddlerExists(title: string): boolean;
  getTiddlerList(title: string, field?: string): string[];
  addTiddler(tiddler: unknown): void;
  deleteTiddler(title: string): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
};

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  getAttribute(name: string, defaultText?: string): string | undefined;
  refreshChildren(changedTiddlers: Record<string, boolean>): boolean;
  refreshSelf(): void;
  refresh?(changedTiddlers: Record<string, boolean>): boolean;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  invokeAction(triggeringWidget: unknown, event: unknown): boolean;
  wiki: Wiki;
}

interface FilterAttrs {
  actionFilter?: string;
  actionTiddler?: string;
}

interface MoveAttrs extends FilterAttrs {
  storyTitle: string;
}

interface RestoreAttrs extends FilterAttrs {
  storyTitle: string;
}

interface TrashManager extends WidgetInstance {
  selected: Record<string, boolean>;
  renderList(container: HTMLElement): void;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

function tiddlerFieldsToSerializable(fields: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  $tw.utils.each(fields, (value, name) => {
    const key = String(name);
    if (key === "title") return;
    if (typeof value === "string") {
      out[key] = value;
      return;
    }
    if (value instanceof Date) {
      out[key] = $tw.utils.stringifyDate(value);
      return;
    }
    if (Array.isArray(value)) {
      out[key] = $tw.utils.stringifyList(value as string[]);
      return;
    }
    if (value == null) {
      out[key] = undefined;
      return;
    }
    out[key] = String(value);
  });
  return out;
}

function readStore(wiki: Wiki): TrashStoreV1 {
  return parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, ""));
}

function writeStore(wiki: Wiki, store: TrashStoreV1): void {
  const prev = wiki.getTiddler(TRASH_STORE_TITLE);
  const text = serializeStore(store);
  wiki.addTiddler(new $tw.Tiddler(prev, { title: TRASH_STORE_TITLE, type: "application/json", text }));
}

function collectActionTitles(wiki: Wiki, self: WidgetInstance, filterAttr?: string, tiddlerAttr?: string): string[] {
  const titles: string[] = [];
  if (filterAttr) {
    titles.push(...wiki.filterTiddlers(filterAttr, self));
  }
  if (tiddlerAttr) {
    titles.push(tiddlerAttr);
  }
  return titles;
}

function removeTitleFromStoryList(wiki: Wiki, storyTitle: string, title: string): void {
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
  wiki.addTiddler(new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next }));
}

function addTitleToStoryTop(wiki: Wiki, storyTitle: string, title: string): void {
  const list = wiki.getTiddlerList(storyTitle);
  const filtered = list.filter((t) => t !== title);
  const next = [title, ...filtered];
  const storyTiddler = wiki.getTiddler(storyTitle);
  wiki.addTiddler(new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next }));
}

function pickFallbackTrashTitle(wiki: Wiki): string | undefined {
  const candidates = wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]]")
    .filter((title) => !isProtectedTitle(title) && !!wiki.getTiddler(title));
  candidates.sort((a, b) => {
    const af = wiki.getTiddler(a)?.fields ?? {};
    const bf = wiki.getTiddler(b)?.fields ?? {};
    return createdOrModifiedKey(bf).localeCompare(createdOrModifiedKey(af)) || a.localeCompare(b);
  });
  return candidates[0];
}

function moveTitlesToTrash(wiki: Wiki, storyTitle: string, titles: string[]): void {
  if (!titles.length) return;
  let store = readStore(wiki);
  const now = new Date().toISOString();
  for (const title of titles) {
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) continue;
    const fieldsSnap = tiddlerFieldsToSerializable(tiddler.fields);
    fieldsSnap.title = title;
    store = upsertItem(store, title, fieldsSnap, now);
  }
  writeStore(wiki, store);
  for (const title of titles) {
    if (!wiki.getTiddler(title)) continue;
    removeTitleFromStoryList(wiki, storyTitle, title);
    wiki.deleteTiddler(title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

function MoveToTrashWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
MoveToTrashWidget.prototype = new Widget(undefined, undefined);

MoveToTrashWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

MoveToTrashWidget.prototype.execute = function (this: WidgetInstance & MoveAttrs) {
  this.actionFilter = this.getAttribute("$filter");
  this.actionTiddler = this.getAttribute("$tiddler");
  this.storyTitle = this.getAttribute("story", "$:/StoryList") ?? "$:/StoryList";
};

MoveToTrashWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$filter || changedAttributes.$tiddler || changedAttributes.story) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

MoveToTrashWidget.prototype.invokeAction = function (this: WidgetInstance & MoveAttrs) {
  const wiki = this.wiki;
  const actionTitles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  const storyTitle = this.storyTitle;
  let titles = actionTitles.filter((title) => !isProtectedTitle(title) && !!wiki.getTiddler(title));
  if (!titles.length) {
    const fallback = wiki
      .getTiddlerList(storyTitle)
      .find((title) => !isProtectedTitle(title) && !!wiki.getTiddler(title));
    if (fallback) titles = [fallback];
  }
  if (!titles.length) {
    const fallback = pickFallbackTrashTitle(wiki);
    if (fallback) titles = [fallback];
  }
  if (!titles.length) {
    const startedAt = Date.now();
    const retry = () => {
      const fallback = pickFallbackTrashTitle(wiki);
      if (fallback && (fallback !== "GettingStarted" || Date.now() - startedAt > 1500)) {
        moveTitlesToTrash(wiki, storyTitle, [fallback]);
        return;
      }
      if (Date.now() - startedAt <= 1500) {
        setTimeout(retry, 100);
      }
    };
    setTimeout(retry, 100);
    return true;
  }
  moveTitlesToTrash(wiki, storyTitle, titles);
  return true;
};

function RestoreFromTrashWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
RestoreFromTrashWidget.prototype = new Widget(undefined, undefined);

RestoreFromTrashWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

RestoreFromTrashWidget.prototype.execute = function (this: WidgetInstance & RestoreAttrs) {
  this.actionFilter = this.getAttribute("$filter");
  this.actionTiddler = this.getAttribute("$tiddler");
  this.storyTitle = this.getAttribute("story", "$:/StoryList") ?? "$:/StoryList";
};

RestoreFromTrashWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$filter || changedAttributes.$tiddler || changedAttributes.story) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

RestoreFromTrashWidget.prototype.invokeAction = function (this: WidgetInstance & RestoreAttrs) {
  const wiki = this.wiki;
  const titles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  let store = readStore(wiki);
  const allExisting = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
  const storyTitle = this.storyTitle;

  for (const originalTitle of titles) {
    const entry = store.items[originalTitle];
    if (!entry) continue;
    const rawFields: Record<string, string | undefined> = { ...entry.fields, title: originalTitle };
    let targetTitle = String(rawFields.title ?? originalTitle);
    if (wiki.tiddlerExists(targetTitle)) {
      targetTitle = uniqueRestoreTitle(targetTitle, allExisting);
    }
    allExisting.add(targetTitle);
    rawFields.title = targetTitle;
    wiki.addTiddler(new $tw.Tiddler(rawFields));
    addTitleToStoryTop(wiki, storyTitle, targetTitle);
    store = removeTitles(store, [originalTitle]);
  }

  writeStore(wiki, store);
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

function DeleteForeverFromTrashWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
DeleteForeverFromTrashWidget.prototype = new Widget(undefined, undefined);

DeleteForeverFromTrashWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

DeleteForeverFromTrashWidget.prototype.execute = function (this: WidgetInstance & FilterAttrs) {
  this.actionFilter = this.getAttribute("$filter");
  this.actionTiddler = this.getAttribute("$tiddler");
};

DeleteForeverFromTrashWidget.prototype.refresh = function (
  this: WidgetInstance,
  changedTiddlers: Record<string, boolean>,
) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$filter || changedAttributes.$tiddler) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

DeleteForeverFromTrashWidget.prototype.invokeAction = function (this: WidgetInstance & FilterAttrs) {
  const wiki = this.wiki;
  const titles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  let store = readStore(wiki);
  for (const title of titles) {
    if (wiki.tiddlerExists(title)) wiki.deleteTiddler(title);
  }
  store = removeTitles(store, titles);
  writeStore(wiki, store);
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

function TrashManagerWidget(this: TrashManager, parseTreeNode: unknown, options: unknown) {
  this.selected = {};
  this.initialise(parseTreeNode, options);
}
TrashManagerWidget.prototype = new Widget(undefined, undefined);

TrashManagerWidget.prototype.render = function (this: TrashManager, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-trash-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderList(container);
};

TrashManagerWidget.prototype.execute = function () {
  /* selection persists across refresh */
};

TrashManagerWidget.prototype.refresh = function (this: TrashManager, changedTiddlers: Record<string, boolean>) {
  if (changedTiddlers[TRASH_STORE_TITLE]) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (container) {
      container.replaceChildren();
      this.renderList(container);
    }
  }
  return false;
};

TrashManagerWidget.prototype.renderList = function (this: TrashManager, container: HTMLElement) {
  const wiki = this.wiki;
  const store = readStore(wiki);
  const titles = listTrashedTitles(store);
  const self = this;
  const storyListTitle = "$:/StoryList";

  const mkBtn = (label: string, onClick: () => void, danger?: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = "tc-btn" + (danger ? " tc-popup-keep" : "");
    b.onclick = onClick;
    return b;
  };

  const toolbar = document.createElement("div");
  toolbar.className = "tiddly-trash-manager-toolbar";
  toolbar.style.cssText = "display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;";

  const selectedTitles = () => titles.filter((t) => self.selected[t]);

  toolbar.appendChild(
    mkBtn("Restore selected", () => {
      const sel = selectedTitles();
      if (!sel.length) return;
      let st = readStore(wiki);
      const allExisting = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
      for (const originalTitle of sel) {
        const entry = st.items[originalTitle];
        if (!entry) continue;
        const rawFields: Record<string, string | undefined> = { ...entry.fields, title: originalTitle };
        let targetTitle = String(rawFields.title ?? originalTitle);
        if (wiki.tiddlerExists(targetTitle)) {
          targetTitle = uniqueRestoreTitle(targetTitle, allExisting);
        }
        allExisting.add(targetTitle);
        rawFields.title = targetTitle;
        wiki.addTiddler(new $tw.Tiddler(rawFields));
        addTitleToStoryTop(wiki, storyListTitle, targetTitle);
        st = removeTitles(st, [originalTitle]);
      }
      writeStore(wiki, st);
      self.selected = {};
      $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
      container.replaceChildren();
      self.renderList(container);
    }),
  );

  toolbar.appendChild(
    mkBtn(
      "Delete forever (selected)",
      () => {
        const sel = selectedTitles();
        if (!sel.length) return;
        let st = readStore(wiki);
        for (const title of sel) {
          if (wiki.tiddlerExists(title)) wiki.deleteTiddler(title);
        }
        st = removeTitles(st, sel);
        writeStore(wiki, st);
        self.selected = {};
        $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
        container.replaceChildren();
        self.renderList(container);
      },
      true,
    ),
  );

  toolbar.appendChild(
    mkBtn(
      "Empty trash",
      () => {
        if (!window.confirm("Permanently delete all items in trash?")) return;
        const st = readStore(wiki);
        for (const title of listTrashedTitles(st)) {
          if (wiki.tiddlerExists(title)) wiki.deleteTiddler(title);
        }
        writeStore(wiki, { version: 1, items: {} });
        self.selected = {};
        $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
        container.replaceChildren();
        self.renderList(container);
      },
      true,
    ),
  );

  container.appendChild(toolbar);

  if (!titles.length) {
    const empty = document.createElement("p");
    empty.className = "tiddly-trash-empty";
    empty.textContent = "Trash is empty.";
    container.appendChild(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "tiddly-trash-table";
  table.style.cssText = "width:100%;border-collapse:collapse;";
  const thead = document.createElement("thead");
  thead.innerHTML =
    "<tr><th></th><th style='text-align:left'>Title</th><th style='text-align:left'>Trashed</th><th></th></tr>";
  table.appendChild(thead);
  const tbody = document.createElement("tbody");

  for (const title of titles) {
    const row = document.createElement("tr");
    const td0 = document.createElement("td");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!self.selected[title];
    cb.onchange = () => {
      if (cb.checked) self.selected[title] = true;
      else delete self.selected[title];
    };
    td0.appendChild(cb);

    const td1 = document.createElement("td");
    td1.textContent = title;

    const td2 = document.createElement("td");
    td2.textContent = store.items[title]?.trashedAt?.slice(0, 19).replace("T", " ") ?? "";

    const td3 = document.createElement("td");
    td3.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;";

    td3.appendChild(
      mkBtn("Restore", () => {
        let st = readStore(wiki);
        const entry = st.items[title];
        if (!entry) return;
        const allExisting = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
        const rawFields: Record<string, string | undefined> = { ...entry.fields, title };
        let targetTitle = String(rawFields.title ?? title);
        if (wiki.tiddlerExists(targetTitle)) {
          targetTitle = uniqueRestoreTitle(targetTitle, allExisting);
        }
        rawFields.title = targetTitle;
        wiki.addTiddler(new $tw.Tiddler(rawFields));
        addTitleToStoryTop(wiki, storyListTitle, targetTitle);
        st = removeTitles(st, [title]);
        writeStore(wiki, st);
        delete self.selected[title];
        $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
        container.replaceChildren();
        self.renderList(container);
      }),
    );

    td3.appendChild(
      mkBtn(
        "Delete forever",
        () => {
          if (!window.confirm(`Permanently remove “${title}” from trash?`)) return;
          let st = readStore(wiki);
          if (wiki.tiddlerExists(title)) wiki.deleteTiddler(title);
          st = removeTitles(st, [title]);
          writeStore(wiki, st);
          delete self.selected[title];
          $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
          container.replaceChildren();
          self.renderList(container);
        },
        true,
      ),
    );

    row.appendChild(td0);
    row.appendChild(td1);
    row.appendChild(td2);
    row.appendChild(td3);
    tbody.appendChild(row);
  }

  table.appendChild(tbody);
  container.appendChild(table);
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["action-movetotrash"] = MoveToTrashWidget;
  exports["action-restorefromtrash"] = RestoreFromTrashWidget;
  exports["action-deleteforeverfromtrash"] = DeleteForeverFromTrashWidget;
  exports["tiddly-trash-manager"] = TrashManagerWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo || event.navigateTo === TRASH_VIEW_TITLE) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", TRASH_VIEW_TITLE);
      return event;
    });
  }
}

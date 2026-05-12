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
    formatDateString(value: Date, template: string): string;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

import {
  ARCHIVE_LABEL,
  createdOrModifiedKey,
  INBOX_LABEL,
  INBOX_ALL_VIEW_TITLE,
  INBOX_VIEW_TITLE,
  JOURNAL_MODE_STATE_TITLE,
  JOURNAL_VIEW_TITLE,
  SNOOZE_UNTIL_FIELD,
  TRASH_STORE_TITLE,
  TRASH_VIEW_TITLE,
  type TrashStoreV1,
  isTrashableTitle,
  listTrashedTitles,
  parseStore,
  removeTitles,
  serializeStore,
  uniqueRestoreTitle,
  upsertItem,
} from "./trash-core";
import { listJournalTitles, shouldStayInJournalMode } from "./journal-list";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  tiddlerExists(title: string): boolean;
  getTiddlerList(title: string, field?: string): string[];
  addTiddler(tiddler: unknown): void;
  deleteTiddler(title: string): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  getTiddlersWithTag(tag: string): string[];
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

/** Put `title` at the front of the story river (so it shows after restore). */
function addTitleToStoryTop(wiki: Wiki, storyTitle: string, title: string): void {
  const list = wiki.getTiddlerList(storyTitle);
  const filtered = list.filter((t) => t !== title);
  const next = [title, ...filtered];
  const storyTiddler = wiki.getTiddler(storyTitle);
  wiki.addTiddler(new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next }));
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

function tagsToList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean);
  if (typeof value === "string") return value.trim() ? value.trim().split(/\s+/) : [];
  return [];
}

function stringifyTags(tags: string[]): string {
  const uniq = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  return $tw.utils.stringifyList(uniq);
}

function isSnoozedUntilFuture(raw: unknown, nowIso: string): boolean {
  if (raw == null) return false;
  const value = String(raw).trim();
  if (!value) return false;
  return value > nowIso;
}

function isInboxCandidate(wiki: Wiki, title: string, nowIso: string): boolean {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler || !isTrashableTitle(title)) return false;
  const fields = tiddler.fields ?? {};
  if (isSnoozedUntilFuture(fields[SNOOZE_UNTIL_FIELD], nowIso)) return false;
  const tags = tagsToList(fields.tags);
  if (tags.includes(TRASH_STORE_TITLE)) return false;
  if (tags.includes(INBOX_LABEL)) return true;
  const userTags = tags.filter((tag) => tag && !tag.startsWith("$:/") && tag !== INBOX_LABEL);
  return userTags.length === 0;
}

function listInboxTitles(wiki: Wiki): string[] {
  const nowIso = new Date().toISOString();
  const candidates = wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((title) => isInboxCandidate(wiki, title, nowIso));
  return candidates;
}

function ensureInboxTagsOnStartup(wiki: Wiki): void {
  const titles = wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((title) => isTrashableTitle(title));
  let changed = false;
  for (const title of titles) {
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) continue;
    const fields = { ...(tiddler.fields ?? {}) };
    const tags = tagsToList(fields.tags);
    if (tags.includes(INBOX_LABEL)) continue;
    const userTags = tags.filter((tag) => tag && !tag.startsWith("$:/") && tag !== INBOX_LABEL);
    if (userTags.length !== 0) continue;
    tags.push(INBOX_LABEL);
    fields.tags = stringifyTags(tags);
    wiki.addTiddler(new $tw.Tiddler(fields));
    changed = true;
  }
  if (changed) $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

function excerpt(text: unknown): string {
  const value = typeof text === "string" ? text : "";
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 3);
  return lines.join(" ").slice(0, 220);
}

function listSelectableTags(wiki: Wiki, currentTitle: string): string[] {
  const tags = wiki
    .filterTiddlers("[tags[]!is[system]sort[]]")
    .map((tag) => String(tag).trim())
    .filter((tag) => tag && !tag.startsWith("$:/"));
  const current = tagsToList(wiki.getTiddler(currentTitle)?.fields?.tags ?? "").filter((tag) => !tag.startsWith("$:/"));
  return [...new Set([...tags, ...current, INBOX_LABEL])].sort((a, b) => a.localeCompare(b));
}

function openTagPicker(wiki: Wiki, title: string, anchor: HTMLElement, onSaved: () => void): void {
  const existing = document.querySelector(".tiddly-inbox-tag-popover");
  existing?.remove();
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const selected = new Set(tagsToList(tiddler.fields?.tags).filter((tag) => !tag.startsWith("$:/")));
  const allTags = listSelectableTags(wiki, title);
  const pop = document.createElement("div");
  pop.className = "tiddly-inbox-tag-popover";
  pop.style.cssText = "position:fixed;z-index:1000;min-width:220px;max-width:280px;max-height:260px;overflow:auto;background:#ffffff;border:1px solid rgba(15,14,12,0.12);border-radius:10px;box-shadow:0 0 0 0.5px rgba(15,14,12,0.05), 0 1px 1px rgba(15,14,12,0.025), 0 4px 14px -8px rgba(15,14,12,0.08);padding:8px;";
  const rect = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, rect.left)}px`;
  pop.style.top = `${rect.bottom + 6}px`;

  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:6px;";
  for (const tag of allTags) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;gap:8px;align-items:center;cursor:pointer;font-size:12.5px;color:#38362f;";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = selected.has(tag);
    input.onchange = () => {
      if (input.checked) selected.add(tag);
      else selected.delete(tag);
    };
    const text = document.createElement("span");
    text.textContent = tag;
    row.appendChild(input);
    row.appendChild(text);
    list.appendChild(row);
  }
  pop.appendChild(list);

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:8px;";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "tc-btn";
  cancel.textContent = "Cancel";
  cancel.onclick = () => pop.remove();
  const save = document.createElement("button");
  save.type = "button";
  save.className = "tc-btn";
  save.textContent = "Save tags";
  save.onclick = () => {
    const latest = wiki.getTiddler(title);
    if (!latest) return;
    const fields = { ...(latest.fields ?? {}) };
    fields.tags = stringifyTags([...selected]);
    wiki.addTiddler(new $tw.Tiddler(fields));
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
    pop.remove();
    onSaved();
  };
  actions.appendChild(cancel);
  actions.appendChild(save);
  pop.appendChild(actions);
  document.body.appendChild(pop);

  const closeOnOutside = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (!target) return;
    if (pop.contains(target) || anchor.contains(target)) return;
    pop.remove();
    document.removeEventListener("mousedown", closeOnOutside, true);
  };
  document.addEventListener("mousedown", closeOnOutside, true);
}

const ALL_PAGE_SIZE = 25;
const ALL_PAGE_STATE_TITLE = "$:/state/tiddly-inbox/all/page";

function listRecentCreatedTitles(wiki: Wiki): string[] {
  return wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((title) => isTrashableTitle(title))
    .sort((a, b) => {
      const af = wiki.getTiddler(a)?.fields ?? {};
      const bf = wiki.getTiddler(b)?.fields ?? {};
      return createdOrModifiedKey(bf).localeCompare(createdOrModifiedKey(af));
    });
}

function triageToArchive(wiki: Wiki, title: string): void {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const fields = { ...(tiddler.fields ?? {}) };
  const tags = tagsToList(fields.tags).filter((tag) => tag !== INBOX_LABEL);
  if (!tags.includes(ARCHIVE_LABEL)) tags.push(ARCHIVE_LABEL);
  fields.tags = stringifyTags(tags);
  delete fields[SNOOZE_UNTIL_FIELD];
  wiki.addTiddler(new $tw.Tiddler(fields));
}

function triageSnooze(wiki: Wiki, title: string, untilIso: string): void {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const fields = { ...(tiddler.fields ?? {}) };
  const tags = tagsToList(fields.tags);
  if (!tags.includes(INBOX_LABEL)) tags.push(INBOX_LABEL);
  fields.tags = stringifyTags(tags);
  fields[SNOOZE_UNTIL_FIELD] = untilIso;
  wiki.addTiddler(new $tw.Tiddler(fields));
}

// ─── action-movetotrash ─────────────────────────────────────────────────────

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
  const titles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  let store = readStore(wiki);
  const now = new Date().toISOString();

  for (const title of titles) {
    if (!isTrashableTitle(title)) continue;
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) continue;
    const fieldsSnap = tiddlerFieldsToSerializable(tiddler.fields);
    fieldsSnap.title = title;
    store = upsertItem(store, title, fieldsSnap, now);
  }

  writeStore(wiki, store);

  for (const title of titles) {
    if (!isTrashableTitle(title)) continue;
    if (!wiki.getTiddler(title)) continue;
    removeTitleFromStoryList(wiki, this.storyTitle, title);
    wiki.deleteTiddler(title);
  }

  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

interface MoveAttrs {
  actionFilter?: string;
  actionTiddler?: string;
  storyTitle: string;
}

// ─── action-restorefromtrash ────────────────────────────────────────────────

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

interface RestoreAttrs {
  actionFilter?: string;
  actionTiddler?: string;
  storyTitle: string;
}

interface FilterAttrs {
  actionFilter?: string;
  actionTiddler?: string;
}

interface DoneAttrs extends FilterAttrs {
  storyTitle: string;
}

interface SnoozeAttrs extends FilterAttrs {
  storyTitle: string;
  until?: string;
}

// ─── action-markdone ────────────────────────────────────────────────────────

function MarkDoneWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
MarkDoneWidget.prototype = new Widget(undefined, undefined);

MarkDoneWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

MarkDoneWidget.prototype.execute = function (this: WidgetInstance & DoneAttrs) {
  this.actionFilter = this.getAttribute("$filter");
  this.actionTiddler = this.getAttribute("$tiddler");
  this.storyTitle = this.getAttribute("story", "$:/StoryList") ?? "$:/StoryList";
};

MarkDoneWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$filter || changedAttributes.$tiddler || changedAttributes.story) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

MarkDoneWidget.prototype.invokeAction = function (this: WidgetInstance & DoneAttrs) {
  const wiki = this.wiki;
  const titles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  for (const title of titles) {
    if (!isTrashableTitle(title)) continue;
    triageToArchive(wiki, title);
    removeTitleFromStoryList(wiki, this.storyTitle, title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

// ─── action-snoozeinbox ─────────────────────────────────────────────────────

function defaultSnoozeUntil(): string {
  const date = new Date();
  date.setHours(date.getHours() + 24);
  return date.toISOString();
}

function SnoozeInboxWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
SnoozeInboxWidget.prototype = new Widget(undefined, undefined);

SnoozeInboxWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

SnoozeInboxWidget.prototype.execute = function (this: WidgetInstance & SnoozeAttrs) {
  this.actionFilter = this.getAttribute("$filter");
  this.actionTiddler = this.getAttribute("$tiddler");
  this.storyTitle = this.getAttribute("story", "$:/StoryList") ?? "$:/StoryList";
  this.until = this.getAttribute("until");
};

SnoozeInboxWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$filter || changedAttributes.$tiddler || changedAttributes.story || changedAttributes.until) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

SnoozeInboxWidget.prototype.invokeAction = function (this: WidgetInstance & SnoozeAttrs) {
  const wiki = this.wiki;
  const titles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  const until = this.until?.trim() || defaultSnoozeUntil();
  for (const title of titles) {
    if (!isTrashableTitle(title)) continue;
    triageSnooze(wiki, title, until);
    removeTitleFromStoryList(wiki, this.storyTitle, title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

// ─── tiddly-inbox-manager ───────────────────────────────────────────────────

interface InboxManager extends WidgetInstance {}
interface AllManager extends WidgetInstance {}

function InboxManagerWidget(this: InboxManager, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
InboxManagerWidget.prototype = new Widget(undefined, undefined);

InboxManagerWidget.prototype.render = function (this: InboxManager, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-inbox-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderList(container);
};

InboxManagerWidget.prototype.execute = function () {};

InboxManagerWidget.prototype.refresh = function (this: InboxManager, changedTiddlers: Record<string, boolean>) {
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

InboxManagerWidget.prototype.renderList = function (this: InboxManager, container: HTMLElement) {
  const wiki = this.wiki;
  const titles = listInboxTitles(wiki);
  const storyTitle = "$:/StoryList";
  const titleEl = document.createElement("p");
  titleEl.textContent = `${titles.length} item${titles.length === 1 ? "" : "s"} in inbox`;
  titleEl.style.cssText = "margin:0 0 12px;color:#38362f;";
  container.appendChild(titleEl);
  if (!titles.length) return;

  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:10px;";
  container.appendChild(list);

  const rerender = () => {
    container.replaceChildren();
    this.renderList(container);
  };

  for (const title of titles) {
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) continue;
    const fields = tiddler.fields ?? {};
    const item = document.createElement("div");
    item.style.cssText = "border:1px solid rgba(15,14,12,0.12);border-radius:10px;padding:10px 12px;cursor:pointer;";
    item.onclick = () => {
      $tw.rootWidget.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };
    const head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;gap:10px;align-items:flex-start;";
    const hTitle = document.createElement("strong");
    hTitle.textContent = title;
    hTitle.style.cursor = "pointer";
    hTitle.onclick = (event) => {
      event.stopPropagation();
      $tw.rootWidget.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;";
    const mkBtn = (label: string, onClick: () => void, danger?: boolean) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.className = "tc-btn" + (danger ? " tc-popup-keep" : "");
      b.onclick = (event) => {
        event.stopPropagation();
        onClick();
      };
      return b;
    };

    const tagBtn = mkBtn("Tags", () => {
      openTagPicker(wiki, title, tagBtn, rerender);
    });
    actions.appendChild(tagBtn);

    actions.appendChild(
      mkBtn("Done", () => {
        triageToArchive(wiki, title);
        removeTitleFromStoryList(wiki, storyTitle, title);
        $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
        rerender();
      }),
    );

    actions.appendChild(
      mkBtn("Snooze", () => {
        triageSnooze(wiki, title, defaultSnoozeUntil());
        removeTitleFromStoryList(wiki, storyTitle, title);
        $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
        rerender();
      }),
    );

    actions.appendChild(
      mkBtn(
        "Trash",
        () => {
          let store = readStore(wiki);
          const snap = tiddlerFieldsToSerializable(fields);
          snap.title = title;
          store = upsertItem(store, title, snap, new Date().toISOString());
          writeStore(wiki, store);
          removeTitleFromStoryList(wiki, storyTitle, title);
          wiki.deleteTiddler(title);
          $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
          rerender();
        },
        true,
      ),
    );

    head.appendChild(hTitle);
    head.appendChild(actions);
    item.appendChild(head);

    const body = document.createElement("div");
    body.textContent = excerpt(fields.text) || "(No text)";
    body.style.cssText = "margin-top:8px;color:#38362f;";
    item.appendChild(body);

    const currentTags = tagsToList(fields.tags).filter((tag) => !tag.startsWith("$:/"));
    if (currentTags.length > 0) {
      const chips = document.createElement("div");
      chips.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;";
      for (const tag of currentTags) {
        const chip = document.createElement("span");
        chip.textContent = tag;
        chip.style.cssText = "display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:4px;background:#f4f3ee;font-size:10.5px;color:#38362f;";
        chips.appendChild(chip);
      }
      item.appendChild(chips);
    }
    list.appendChild(item);
  }
};

// ─── tiddly-inbox-all-manager ──────────────────────────────────────────────

function AllManagerWidget(this: AllManager, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
AllManagerWidget.prototype = new Widget(undefined, undefined);

AllManagerWidget.prototype.render = function (this: AllManager, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-inbox-all-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderList(container);
};

AllManagerWidget.prototype.execute = function () {};

AllManagerWidget.prototype.refresh = function (this: AllManager, changedTiddlers: Record<string, boolean>) {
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

AllManagerWidget.prototype.renderList = function (this: AllManager, container: HTMLElement) {
  const wiki = this.wiki;
  const titles = listRecentCreatedTitles(wiki);
  const totalPages = Math.max(1, Math.ceil(titles.length / ALL_PAGE_SIZE));
  const currentRaw = Number.parseInt(wiki.getTiddlerText(ALL_PAGE_STATE_TITLE, "1"), 10);
  const currentPage = Number.isFinite(currentRaw) ? Math.min(Math.max(currentRaw, 1), totalPages) : 1;
  const start = (currentPage - 1) * ALL_PAGE_SIZE;
  const pageTitles = titles.slice(start, start + ALL_PAGE_SIZE);
  const storyTiddler = wiki.getTiddler("$:/StoryList");
  wiki.addTiddler(
    new $tw.Tiddler({ title: "$:/StoryList" }, storyTiddler, { list: [...pageTitles, INBOX_ALL_VIEW_TITLE] }),
  );
  for (const title of pageTitles) {
    wiki.addTiddler(new $tw.Tiddler({ title: `$:/state/folded/${title}`, text: "yes" }));
  }

  const titleEl = document.createElement("p");
  titleEl.textContent = `Showing ${pageTitles.length} of ${titles.length} notes`;
  titleEl.style.cssText = "margin:0 0 12px;color:#38362f;";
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
      wiki.addTiddler(new $tw.Tiddler({ title: ALL_PAGE_STATE_TITLE, text: String(targetPage) }));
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

// ─── action-deleteforeverfromtrash ─────────────────────────────────────────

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

DeleteForeverFromTrashWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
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

// ─── tiddly-trash-manager ───────────────────────────────────────────────────

interface TrashManager extends WidgetInstance {
  selected: Record<string, boolean>;
  renderList(container: HTMLElement): void;
}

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

TrashManagerWidget.prototype.execute = function (this: TrashManager) {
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
  if ($tw.wiki && typeof $tw.wiki.filterTiddlers === "function" && typeof $tw.wiki.addTiddler === "function") {
    ensureInboxTagsOnStartup($tw.wiki);
  }
  exports["action-movetotrash"] = MoveToTrashWidget;
  exports["action-restorefromtrash"] = RestoreFromTrashWidget;
  exports["action-deleteforeverfromtrash"] = DeleteForeverFromTrashWidget;
  exports["action-markdone"] = MarkDoneWidget;
  exports["action-snoozeinbox"] = SnoozeInboxWidget;
  exports["tiddly-trash-manager"] = TrashManagerWidget;
  exports["tiddly-inbox-manager"] = InboxManagerWidget;
  exports["tiddly-inbox-all-manager"] = AllManagerWidget;
  if ($tw.hooks) {
    let focusedTitle = "";
    const isTypingTarget = (event: KeyboardEvent): boolean => {
      const target = event.target as HTMLElement | null;
      if (!target) return false;
      const tag = target.tagName;
      return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    };
    const listFrameTitles = (): string[] => {
      const frames = document.querySelectorAll(".tc-tiddler-frame[data-tiddler-title]");
      const titles: string[] = [];
      frames.forEach((frame) => {
        const title = (frame as HTMLElement).getAttribute("data-tiddler-title") || "";
        if (title) titles.push(title);
      });
      return titles;
    };
    const applyFocus = (title: string): void => {
      focusedTitle = title;
      syncFocusedFrame();
      const frames = document.querySelectorAll(".tc-tiddler-frame[data-tiddler-title]");
      let frame: HTMLElement | null = null;
      frames.forEach((node) => {
        const element = node as HTMLElement;
        if (!frame && (element.getAttribute("data-tiddler-title") || "") === title) {
          frame = element;
        }
      });
      frame?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    const clearFocus = (): void => {
      focusedTitle = "";
      const frames = document.querySelectorAll(".tc-tiddler-frame");
      frames.forEach((frame) => (frame as HTMLElement).classList.remove("tc-tiddler-frame-focused"));
    };
    const findDraftFor = (title: string): string | null => {
      const draft = $tw.wiki.filterTiddlers(`[all[tiddlers]has[draft.of]draft.of[${title}]]`)[0];
      return draft ? String(draft) : null;
    };
    const syncFocusedFrame = () => {
      const frames = document.querySelectorAll(".tc-tiddler-frame");
      frames.forEach((frame) => {
        const node = frame as HTMLElement;
        const title = node.getAttribute("data-tiddler-title") || "";
        if (focusedTitle && title === focusedTitle) node.classList.add("tc-tiddler-frame-focused");
        else node.classList.remove("tc-tiddler-frame-focused");
      });
    };
    document.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      const frame = target.closest(".tc-tiddler-frame") as HTMLElement | null;
      if (!frame) return;
      focusedTitle = frame.getAttribute("data-tiddler-title") || "";
      syncFocusedFrame();
    }, true);
    document.addEventListener("keydown", (event) => {
      if (!focusedTitle && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        const titles = listFrameTitles();
        if (!titles.length) return;
        event.preventDefault();
        applyFocus(titles[0]);
        return;
      }
      if (isTypingTarget(event) && event.key !== "Escape") return;
      if (!focusedTitle) return;
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const titles = listFrameTitles();
        const index = titles.indexOf(focusedTitle);
        if (index < 0) return;
        const nextIndex = event.key === "ArrowDown" ? Math.min(index + 1, titles.length - 1) : Math.max(index - 1, 0);
        if (nextIndex === index) return;
        event.preventDefault();
        applyFocus(titles[nextIndex]);
        return;
      }
      if (event.key === "e" || event.key === "E") {
        event.preventDefault();
        $tw.rootWidget.dispatchEvent({
          type: "tm-edit-tiddler",
          param: focusedTitle,
          tiddlerTitle: focusedTitle,
        });
        return;
      }
      if (event.key === "Escape") {
        const draftTitle = findDraftFor(focusedTitle);
        if (draftTitle) {
          event.preventDefault();
          $tw.rootWidget.dispatchEvent({
            type: "tm-cancel-tiddler",
            param: draftTitle,
            tiddlerTitle: draftTitle,
          });
          return;
        }
        event.preventDefault();
        clearFocus();
      }
    }, true);
    $tw.hooks.addHook("th-page-refreshed", function () {
      syncFocusedFrame();
    });
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo) {
        return event;
      }
      const journalModeRaw = $tw.wiki.getTiddlerText(JOURNAL_MODE_STATE_TITLE, "");
      if (journalModeRaw.trim() === "yes") {
        const journalSet = new Set(
          listJournalTitles($tw.wiki, $tw.utils.formatDateString.bind($tw.utils)),
        );
        if (!shouldStayInJournalMode(event.navigateTo, journalSet, (t) => $tw.wiki.getTiddler(t))) {
          const prevMode = $tw.wiki.getTiddler(JOURNAL_MODE_STATE_TITLE);
          $tw.wiki.addTiddler(new $tw.Tiddler(prevMode, { title: JOURNAL_MODE_STATE_TITLE, text: "" }));
        }
      }
      if (
        !event ||
        !event.navigateTo ||
        event.navigateTo === TRASH_VIEW_TITLE ||
        event.navigateTo === INBOX_VIEW_TITLE ||
        event.navigateTo === INBOX_ALL_VIEW_TITLE ||
        event.navigateTo === JOURNAL_VIEW_TITLE
      ) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", TRASH_VIEW_TITLE);
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", INBOX_VIEW_TITLE);
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", INBOX_ALL_VIEW_TITLE);
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", JOURNAL_VIEW_TITLE);
      return event;
    });
  }
}

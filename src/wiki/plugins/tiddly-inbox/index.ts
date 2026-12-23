/**
 * Inbox widgets and startup hooks for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-inbox/inbox.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const window: Window &
  typeof globalThis & {
    __TW_TAURI_BRIDGE__?: {
      tw_put_tiddler?: (title: string, fields: Record<string, unknown>) => Promise<unknown>;
    };
  };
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
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: {
    addTiddler(tiddler: unknown): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    filterTiddlers(filter: string): string[];
    deleteTiddler(title: string): void;
  };
};

import {
  ARCHIVE_LABEL,
  INBOX_LABEL,
  INBOX_VIEW_TITLE,
  JOURNAL_MODE_STATE_TITLE,
  JOURNAL_VIEW_TITLE,
  SNOOZE_UNTIL_FIELD,
  TRASH_STORE_TITLE,
  parseStore,
  serializeStore,
  upsertItem,
} from "../tiddly-trash/trash-core";
import { AlarmClock, Check, createElement as createIcon, type IconNode, Tag, Trash2 } from "lucide";
import { isProtectedTitle } from "../shared-utils";
import { effectiveInboxTags, listInboxTitles, listSnoozedTitles, stringifyTags, tagsFromFields } from "./inbox-core";
import { listJournalTitles, shouldStayInJournalMode } from "./journal-list";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  addTiddler(tiddler: unknown): void;
  deleteTiddler(title: string): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  getTiddlerList(title: string, field?: string): string[];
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
  dispatchEvent(event: Record<string, unknown>): boolean;
  domNodes: Element[];
  parentDomNode?: Element | null;
  invokeAction(triggeringWidget: unknown, event: unknown): boolean;
  wiki: Wiki;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;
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
      out[key] = $tw.utils.stringifyList(value);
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

function readTrashStore(wiki: Wiki) {
  return parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, ""));
}

function writeTrashStore(wiki: Wiki, store: ReturnType<typeof parseStore>): void {
  const prev = wiki.getTiddler(TRASH_STORE_TITLE);
  const text = serializeStore(store);
  wiki.addTiddler(new $tw.Tiddler(prev, { title: TRASH_STORE_TITLE, type: "application/json", text }));
}

function moveTitlesToTrash(wiki: Wiki, storyTitle: string, titles: string[]): void {
  if (!titles.length) return;
  let store = readTrashStore(wiki);
  const now = new Date().toISOString();
  for (const title of titles) {
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) continue;
    const fieldsSnap = tiddlerFieldsToSerializable(tiddler.fields);
    fieldsSnap.title = title;
    store = upsertItem(store, title, fieldsSnap, now);
  }
  writeTrashStore(wiki, store);
  for (const title of titles) {
    if (!wiki.getTiddler(title)) continue;
    removeTitleFromStoryList(wiki, storyTitle, title);
    wiki.deleteTiddler(title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

function excerpt(text: unknown): string {
  const value = typeof text === "string" ? text : "";
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3);
  return lines.join(" ").slice(0, 220);
}

function listSelectableTags(wiki: Wiki, currentTitle: string): string[] {
  const tags = wiki
    .filterTiddlers("[tags[]!is[system]sort[]]")
    .map((tag) => String(tag).trim())
    .filter((tag) => tag && !tag.startsWith("$:/"));
  const currentFields = wiki.getTiddler(currentTitle)?.fields ?? {};
  const current = tagsFromFields(currentFields).filter((tag) => !tag.startsWith("$:/"));
  return [...new Set([...tags, ...current, INBOX_LABEL])].sort((a, b) => a.localeCompare(b));
}

function openTagPicker(wiki: Wiki, title: string, anchor: HTMLElement, onSaved: () => void): void {
  const existing = document.querySelector(".tiddly-inbox-tag-popover");
  existing?.remove();
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const selected = new Set(tagsFromFields(tiddler.fields ?? {}).filter((tag) => !tag.startsWith("$:/")));
  const allTags = listSelectableTags(wiki, title);
  const pop = document.createElement("div");
  pop.className = "tiddly-inbox-tag-popover";
  pop.style.cssText =
    "position:fixed;z-index:1000;min-width:220px;max-width:280px;max-height:260px;overflow:auto;background:var(--popover);border:1px solid var(--border);border-radius:10px;box-shadow:var(--shadow-lg);padding:8px;";
  const rect = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, rect.left)}px`;
  pop.style.top = `${rect.bottom + 6}px`;

  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:6px;";
  for (const tag of allTags) {
    const row = document.createElement("label");
    row.style.cssText =
      "display:flex;gap:8px;align-items:center;cursor:pointer;font-size:12.5px;color:var(--foreground);";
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
    fields.tag = stringifyTags([...selected]);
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

function triageToArchive(wiki: Wiki, title: string): Record<string, unknown> | null {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return null;
  const fields = { ...(tiddler.fields ?? {}) };
  const tags = effectiveInboxTags(fields).filter((tag) => tag !== INBOX_LABEL);
  if (!tags.includes(ARCHIVE_LABEL)) tags.push(ARCHIVE_LABEL);
  fields.tag = stringifyTags(tags);
  delete fields[SNOOZE_UNTIL_FIELD];
  wiki.addTiddler(new $tw.Tiddler(fields));
  return fields;
}

function persistTriageResult(wiki: Wiki, title: string, fields?: Record<string, unknown> | null): void {
  const latest = wiki.getTiddler(title);
  if (!latest) return;
  wiki.addTiddler(new $tw.Tiddler(latest, { title }));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

function triageSnooze(wiki: Wiki, title: string, untilIso: string): void {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const fields = { ...(tiddler.fields ?? {}) };
  const tags = effectiveInboxTags(fields);
  if (!tags.includes(INBOX_LABEL)) tags.push(INBOX_LABEL);
  fields.tag = stringifyTags(tags);
  fields[SNOOZE_UNTIL_FIELD] = untilIso;
  wiki.addTiddler(new $tw.Tiddler(fields));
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

function collectActionTitles(wiki: Wiki, self: WidgetInstance, filterAttr?: string, tiddlerAttr?: string): string[] {
  const titles: string[] = [];
  if (filterAttr) titles.push(...wiki.filterTiddlers(filterAttr, self));
  if (tiddlerAttr) titles.push(tiddlerAttr);
  return titles;
}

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
  const requested = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  const inboxSet = new Set(listInboxTitles(wiki));
  const titles =
    requested.filter((title) => inboxSet.has(title)).length > 0
      ? requested.filter((title) => inboxSet.has(title))
      : listInboxTitles(wiki);
  for (const title of titles) {
    if (isProtectedTitle(title)) continue;
    const archivedFields = triageToArchive(wiki, title);
    removeTitleFromStoryList(wiki, this.storyTitle, title);
    persistTriageResult(wiki, title, archivedFields);
  }
  return true;
};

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
    if (isProtectedTitle(title)) continue;
    triageSnooze(wiki, title, until);
    removeTitleFromStoryList(wiki, this.storyTitle, title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

interface InboxManager extends WidgetInstance {
  inboxTab: "inbox" | "snoozed";
}
function InboxManagerWidget(this: InboxManager, parseTreeNode: unknown, options: unknown) {
  this.inboxTab = "inbox";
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
  const storyTitle = "$:/StoryList";
  const tab = this.inboxTab ?? "inbox";
  const inboxTitles = listInboxTitles(wiki);
  const snoozedTitles = listSnoozedTitles(wiki);
  const titles = [...new Set(tab === "inbox" ? inboxTitles : snoozedTitles)];

  const tabRow = document.createElement("div");
  tabRow.setAttribute("role", "tablist");
  tabRow.setAttribute("aria-label", "Inbox views");
  tabRow.className = "river-tabs";
  tabRow.style.cssText = "display:inline-flex;margin-bottom:12px;";

  const rerender = () => {
    container.replaceChildren();
    this.renderList(container);
  };

  const mkTab = (id: "inbox" | "snoozed", label: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", tab === id ? "true" : "false");
    btn.textContent = label;
    btn.className = "river-tab" + (tab === id ? " active" : "");
    btn.style.cssText = "border:0;cursor:pointer;font-family:inherit;" + (tab === id ? "" : "background:transparent;");
    btn.onclick = () => {
      this.inboxTab = id;
      rerender();
    };
    return btn;
  };

  tabRow.dataset.tiddlyPart = "inbox:tabs";
  tabRow.appendChild(mkTab("inbox", "Inbox"));
  tabRow.appendChild(mkTab("snoozed", "Snoozed"));
  container.appendChild(tabRow);

  const titleEl = document.createElement("p");
  titleEl.textContent =
    tab === "inbox"
      ? `${inboxTitles.length} item${inboxTitles.length === 1 ? "" : "s"} in inbox`
      : `${snoozedTitles.length} snoozed item${snoozedTitles.length === 1 ? "" : "s"}`;
  titleEl.style.cssText = "margin:0 0 12px;color:var(--foreground);";
  titleEl.dataset.tiddlyPart = "inbox:count";
  container.appendChild(titleEl);
  if (!titles.length) return;

  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:10px;";
  list.dataset.tiddlyPart = "inbox:list";
  container.appendChild(list);

  for (const title of titles) {
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) continue;
    const fields = tiddler.fields ?? {};
    const item = document.createElement("div");
    item.style.cssText = "border:1px solid var(--border);border-radius:10px;padding:10px 12px;cursor:pointer;";
    item.dataset.tiddlyPart = "inbox:item";
    item.dataset.tiddlyTitle = title;
    item.onclick = () => {
      this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };
    const head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;gap:10px;align-items:flex-start;";
    const hTitle = document.createElement("strong");
    hTitle.textContent = title;
    hTitle.style.cursor = "pointer";
    hTitle.onclick = (event) => {
      event.stopPropagation();
      this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;";
    const mkBtn = (label: string, icon: IconNode, onClick: () => void, danger?: boolean) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.title = label;
      b.appendChild(createIcon(icon, { width: 16, height: 16, "aria-hidden": "true" }));
      b.className = "tc-btn-invisible" + (danger ? " tc-popup-keep" : "");
      b.style.cssText = "display:inline-flex;align-items:center;justify-content:center;padding:4px;";
      b.onclick = (event) => {
        event.stopPropagation();
        onClick();
      };
      return b;
    };

    const tagBtn = mkBtn("Tags", Tag, () => {
      openTagPicker(wiki, title, tagBtn, rerender);
    });
    actions.appendChild(tagBtn);

    actions.appendChild(
      mkBtn("Done", Check, () => {
        const archivedFields = triageToArchive(wiki, title);
        removeTitleFromStoryList(wiki, storyTitle, title);
        persistTriageResult(wiki, title, archivedFields);
        rerender();
      }),
    );

    actions.appendChild(
      mkBtn("Snooze", AlarmClock, () => {
        triageSnooze(wiki, title, defaultSnoozeUntil());
        removeTitleFromStoryList(wiki, storyTitle, title);
        $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
        rerender();
      }),
    );

    actions.appendChild(
      mkBtn(
        "Trash",
        Trash2,
        () => {
          moveTitlesToTrash(wiki, storyTitle, [title]);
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
    body.style.cssText = "margin-top:8px;color:var(--foreground);";
    item.appendChild(body);

    const currentTags = tagsFromFields(fields).filter((tag) => !tag.startsWith("$:/"));
    if (currentTags.length > 0) {
      const chips = document.createElement("div");
      chips.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;";
      for (const tag of currentTags) {
        const chip = document.createElement("span");
        chip.textContent = tag;
        chip.style.cssText =
          "display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:4px;background:var(--muted);font-size:10.5px;color:var(--foreground);";
        chips.appendChild(chip);
      }
      item.appendChild(chips);
    }
    list.appendChild(item);
  }
};

// ─── Home widget: small Inbox summary tile for the Home grid ─────────────────

interface InboxHomeInstance extends WidgetInstance {}

function InboxHomeWidget(this: InboxHomeInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
InboxHomeWidget.prototype = new Widget(undefined, undefined);

InboxHomeWidget.prototype.render = function (this: InboxHomeInstance, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "home-inbox-widget";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderSummary(container);
};

InboxHomeWidget.prototype.execute = function () {};

InboxHomeWidget.prototype.refresh = function (this: InboxHomeInstance, changedTiddlers: Record<string, boolean>) {
  const significant = Object.keys(changedTiddlers).some((title) => !title.startsWith("$:/temp/"));
  if (significant) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (container) {
      container.replaceChildren();
      this.renderSummary(container);
    }
  }
  return false;
};

InboxHomeWidget.prototype.renderSummary = function (this: InboxHomeInstance, container: HTMLElement) {
  const wiki = this.wiki;
  const titles = listInboxTitles(wiki);

  const heading = document.createElement("h2");
  heading.textContent = "Inbox";
  heading.style.cssText = "margin:0 0 8px;font-size:14px;";
  container.appendChild(heading);

  const count = document.createElement("p");
  count.textContent =
    titles.length === 0 ? "Inbox is empty." : `${titles.length} item${titles.length === 1 ? "" : "s"} waiting`;
  count.style.cssText = "margin:0 0 10px;color:var(--foreground);font-size:12.5px;";
  container.appendChild(count);

  if (titles.length > 0) {
    const preview = document.createElement("div");
    preview.style.cssText = "display:flex;flex-direction:column;gap:6px;margin-bottom:10px;";
    for (const title of titles.slice(0, 3)) {
      const row = document.createElement("div");
      row.textContent = title;
      row.style.cssText = "cursor:pointer;font-size:12.5px;";
      row.onclick = () => {
        this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
      };
      preview.appendChild(row);
    }
    container.appendChild(preview);
  }

  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "tc-btn";
  openBtn.textContent = "Open Inbox";
  openBtn.onclick = () => {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: INBOX_VIEW_TITLE });
  };
  container.appendChild(openBtn);
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["action-markdone"] = MarkDoneWidget;
  exports["action-snoozeinbox"] = SnoozeInboxWidget;
  exports["tiddly-inbox-manager"] = InboxManagerWidget;
  exports["tiddly-inbox-home-widget"] = InboxHomeWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo) {
        return event;
      }
      const journalModeRaw = $tw.wiki.getTiddlerText(JOURNAL_MODE_STATE_TITLE, "");
      if (journalModeRaw.trim() === "yes") {
        const journalSet = new Set(listJournalTitles($tw.wiki, $tw.utils.formatDateString.bind($tw.utils)));
        if (!shouldStayInJournalMode(event.navigateTo, journalSet, (t) => $tw.wiki.getTiddler(t))) {
          const prevMode = $tw.wiki.getTiddler(JOURNAL_MODE_STATE_TITLE);
          $tw.wiki.addTiddler(new $tw.Tiddler(prevMode, { title: JOURNAL_MODE_STATE_TITLE, text: "" }));
        }
      }
      if (!event.navigateTo || event.navigateTo === INBOX_VIEW_TITLE || event.navigateTo === JOURNAL_VIEW_TITLE) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", INBOX_VIEW_TITLE);
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", JOURNAL_VIEW_TITLE);
      return event;
    });
  }
}

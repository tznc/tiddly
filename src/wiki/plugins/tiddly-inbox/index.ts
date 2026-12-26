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
    nextTick(fn: () => void): void;
    each<T>(
      collection: Record<string, T> | T[] | null | undefined,
      callback: (value: T, key: string | number) => void,
    ): void;
    stringifyDate(value: Date): string;
    stringifyList(values: string[]): string;
    formatDateString(value: Date, template: string): string;
  };
  rootWidget: {
    dispatchEvent: (e: Record<string, unknown>) => void;
    invokeActionString(actions: string, widget: null, event: null, variables: Record<string, string>): void;
  };
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: {
    addTiddler(tiddler: unknown): void;
    isShadowTiddler(title: string): boolean;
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
  SNOOZE_UNTIL_FIELD,
  TRASH_STORE_TITLE,
  TRASH_VIEW_TITLE,
  parseStore,
  serializeStore,
} from "../tiddly-trash/trash-core";
import { AlarmClock, Check, createElement as createIcon, type IconNode, Tag, Trash2 } from "lucide";
import { Tag as TagIcon } from "lucide-react";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MultiSelect } from "../components/multi-select";
import { showNotice } from "../lib/notice";
import { reopen } from "../lib/reopen";
import { notePreview } from "../lib/snippet";
import { stashNotes } from "../lib/stash-notes";
import { tileButton, tileGroup, tileText } from "../lib/tile-dom";
import { isProtectedTitle } from "../shared-utils";
import {
  INBOX_EMPTY_TEXT,
  effectiveInboxTags,
  listInboxTitles,
  listSnoozedTitles,
  pickedTags,
  savePickedTags,
  stringifyTags,
  tagsToList,
  whenLabel,
} from "./inbox-core";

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
  // The Trash plugin's action also offers Undo. The code below is for a wiki with that plugin off.
  if ($tw.wiki.isShadowTiddler(TRASH_VIEW_TITLE)) {
    for (const card of titles) {
      $tw.rootWidget.invokeActionString("<$action-movetotrash $tiddler=<<card>>/>", null, null, { card });
    }
    return;
  }
  const { store, removed } = stashNotes(readTrashStore(wiki), wiki, titles, tiddlerFieldsToSerializable);
  writeTrashStore(wiki, store);
  for (const title of removed) {
    removeTitleFromStoryList(wiki, storyTitle, title);
    wiki.deleteTiddler(title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

function listSelectableTags(wiki: Wiki, currentTitle: string): string[] {
  const tags = wiki
    .filterTiddlers("[tags[]!is[system]sort[]]")
    .map((tag) => String(tag).trim())
    .filter((tag) => tag && !tag.startsWith("$:/"));
  const currentFields = wiki.getTiddler(currentTitle)?.fields ?? {};
  const current = pickedTags(currentFields);
  return [...new Set([...tags, ...current, INBOX_LABEL])].sort((a, b) => a.localeCompare(b));
}

let closeTagPicker: ((returnFocus?: boolean, discard?: boolean) => void) | undefined;
/** True from a picker's save until the list has redrawn. */
let redrawDue = false;

function openTagPicker(wiki: Wiki, title: string, anchor: HTMLElement, onSaved: () => void): void {
  closeTagPicker?.();
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const opened = pickedTags(tiddler.fields ?? {});
  let selected = opened;
  const options = listSelectableTags(wiki, title).map((tag) => ({ value: tag, label: tag }));
  const manager = anchor.closest(".tiddly-inbox-manager");
  const cards = () => Array.from(manager?.querySelectorAll<HTMLElement>("[data-tiddly-title]") ?? []);
  const index = cards().findIndex((card) => card.dataset.tiddlyTitle === title);
  const pop = document.createElement("div");
  pop.className = "tiddly-inbox-tag-popover";
  pop.style.cssText = "position:fixed;z-index:1000;width:min(280px, 100vw - 16px);";
  const root = createRoot(pop);
  const draw = () =>
    flushSync(() =>
      root.render(
        createElement(MultiSelect, {
          options,
          value: selected,
          onValueChange: (next: string[]) => {
            selected = next.filter((tag) => !tag.startsWith("$:/"));
            draw();
          },
          creatable: true,
          label: "Tags",
          placeholder: "Search tags...",
          createLabel: "Create tag",
          emptyText: "No tags found.",
          icon: createElement(TagIcon),
        }),
      ),
    );

  const save = () => {
    const latest = wiki.getTiddler(title);
    if (!latest) return false;
    const fields = latest.fields ?? {};
    // Only what changed here is applied, so a tag that the note got elsewhere meanwhile stays.
    const kept = pickedTags(fields).filter((tag) => selected.includes(tag) || !opened.includes(tag));
    const next = savePickedTags(fields, new Set([...kept, ...selected.filter((tag) => !opened.includes(tag))]));
    const tags = stringifyTags(tagsToList(fields.tags)) || undefined;
    if (next.tags === tags && next.tag === (fields.tag || undefined)) return false;
    wiki.addTiddler(new $tw.Tiddler(latest, next));
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
    return true;
  };
  const ownCard = () => cards().find((card) => card.dataset.tiddlyTitle === title);
  const tagsButton = (card?: HTMLElement) => card?.querySelector<HTMLElement>('[aria-label="Tags"]');
  const focusLine = () => {
    const list = cards();
    tagsButton(ownCard() ?? list[Math.min(index, list.length - 1)])?.focus();
  };
  const close = (returnFocus?: boolean, discard?: boolean) => {
    closeTagPicker = undefined;
    document.removeEventListener("click", closeOnOutside, true);
    const saved = !discard && save();
    root.unmount();
    pop.remove();
    redrawDue ||= saved;
    // The list redraws on the wiki's next tick. A redraw before then would swallow the click that closed the picker.
    $tw.utils.nextTick(() => {
      redrawDue = false;
      if (saved) onSaved();
      if (returnFocus) focusLine();
    });
  };
  const closeOnOutside = (event: MouseEvent) => {
    if (!pop.contains(event.target as Node)) close();
  };

  document.body.appendChild(pop);
  draw();
  const place = (button: HTMLElement) => {
    const rect = button.getBoundingClientRect();
    // Near the bottom, the field goes above the button and grows upwards as chips wrap.
    const above = rect.bottom + 120 > window.innerHeight;
    pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - pop.offsetWidth - 8))}px`;
    pop.style.top = above ? "" : `${rect.bottom + 6}px`;
    pop.style.bottom = above ? `${window.innerHeight - rect.top + 6}px` : "";
  };
  place(anchor);
  pop.onkeydown = (event) => {
    // The first Escape closes the list and does not reach here. The next one closes the picker.
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      setTimeout(() => {
        if (pop.isConnected && !pop.contains(document.activeElement)) close(true);
      });
    }
  };
  document.addEventListener("click", closeOnOutside, true);
  closeTagPicker = close;
  pop.querySelector("input")?.focus();
  // The click that opened this picker saved another one, so this note's card is about to move.
  if (redrawDue) {
    $tw.utils.nextTick(() => {
      if (!pop.isConnected) return;
      const button = tagsButton(ownCard());
      if (button) place(button);
      // Its note left the list, so nothing was picked here, and a save would undo the one just made.
      else close(false, true);
    });
  }
}

function triageToArchive(wiki: Wiki, title: string): void {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const fields = { ...(tiddler.fields ?? {}) };
  const tags = effectiveInboxTags(fields).filter((tag) => tag !== INBOX_LABEL);
  if (!tags.includes(ARCHIVE_LABEL)) tags.push(ARCHIVE_LABEL);
  fields.tag = stringifyTags(tags);
  delete fields[SNOOZE_UNTIL_FIELD];
  wiki.addTiddler(new $tw.Tiddler(fields));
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

/** Runs `apply` on each note, closes it, and says `message` with an Undo of both. */
function triage(
  wiki: Wiki,
  storyTitle: string,
  titles: string[],
  message: string,
  apply: (title: string) => void,
): void {
  const story = wiki.getTiddlerList(storyTitle);
  const before = titles.flatMap((title) => {
    const fields = wiki.getTiddler(title)?.fields;
    return fields ? [{ title, fields }] : [];
  });
  for (const title of titles) {
    apply(title);
    removeTitleFromStoryList(wiki, storyTitle, title);
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  if (!before.length) return;
  const undo = () => {
    for (const { title, fields } of before) {
      const latest = wiki.getTiddler(title);
      if (!latest) continue;
      const state = { tag: fields.tag, [SNOOZE_UNTIL_FIELD]: fields[SNOOZE_UNTIL_FIELD] };
      wiki.addTiddler(new $tw.Tiddler(latest, state));
    }
    reopen(wiki, storyTitle, story, titles);
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  };
  showNotice({ text: message, action: { label: "Undo", run: undo } });
}

function markDone(wiki: Wiki, storyTitle: string, titles: string[]): void {
  triage(wiki, storyTitle, titles, "Marked done", (title) => triageToArchive(wiki, title));
}

function snooze(wiki: Wiki, storyTitle: string, titles: string[], until: string): void {
  const message = `Snoozed until ${whenLabel(until)}`;
  triage(wiki, storyTitle, titles, message, (title) => triageSnooze(wiki, title, until));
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
  const titles = [...new Set(collectActionTitles(wiki, this, this.actionFilter, this.actionTiddler))];
  const allowed = titles.filter((title) => !isProtectedTitle(title));
  markDone(wiki, this.storyTitle, allowed);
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
  const allowed = titles.filter((title) => !isProtectedTitle(title));
  snooze(wiki, this.storyTitle, allowed, until);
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
  if (tab === "snoozed") {
    titleEl.textContent = `${snoozedTitles.length} snoozed item${snoozedTitles.length === 1 ? "" : "s"}`;
  } else if (inboxTitles.length === 0) {
    titleEl.textContent = INBOX_EMPTY_TEXT;
  } else {
    titleEl.textContent = `${inboxTitles.length} item${inboxTitles.length === 1 ? "" : "s"} in inbox`;
  }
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
        markDone(wiki, storyTitle, [title]);
        rerender();
      }),
    );

    actions.appendChild(
      mkBtn("Snooze", AlarmClock, () => {
        snooze(wiki, storyTitle, [title], defaultSnoozeUntil());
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
    body.textContent = notePreview(fields).slice(0, 220) || "(No text)";
    body.style.cssText = "margin-top:8px;color:var(--foreground);";
    item.appendChild(body);

    if (tab === "snoozed") {
      const back = document.createElement("div");
      back.textContent = `Back ${whenLabel(String(fields[SNOOZE_UNTIL_FIELD]))}`;
      back.style.cssText = "margin-top:8px;font-size:12px;color:var(--muted-foreground);";
      item.appendChild(back);
    }

    const currentTags = tagsToList(fields.tags).filter((tag) => !tag.startsWith("$:/"));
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

  container.appendChild(
    tileText(titles.length === 0 ? INBOX_EMPTY_TEXT : `${titles.length} item${titles.length === 1 ? "" : "s"} waiting`),
  );
  if (titles.length === 0) return;
  const mkRow = (label: string, target: string) =>
    tileButton(label, () => this.dispatchEvent({ type: "tm-navigate", navigateTo: target }), "tiddly-tile-row");
  const rows = titles.slice(0, 3).map((title) => mkRow(title, title));
  if (titles.length > rows.length) rows.push(mkRow(`See all ${titles.length}`, INBOX_VIEW_TITLE));
  container.appendChild(tileGroup("tiddly-tile-list", rows));
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["action-markdone"] = MarkDoneWidget;
  exports["action-snoozeinbox"] = SnoozeInboxWidget;
  exports["tiddly-inbox-manager"] = InboxManagerWidget;
  exports["tiddly-inbox-home-widget"] = InboxHomeWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event?.navigateTo || event.navigateTo === INBOX_VIEW_TITLE) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", INBOX_VIEW_TITLE);
      return event;
    });
  }
}

/**
 * Inbox widgets and startup hooks for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-inbox/inbox.js` (module-type: widget).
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
import { AlarmClock, Check, createElement as createIcon, type IconNode, Inbox, Tag, Trash2 } from "lucide";
import { Tag as TagIcon } from "lucide-react";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MultiSelect } from "../components/multi-select";
import { readTodoSequence, TODO_KEYWORDS_CONFIG } from "../tiddly-org/todo-actions";
import { showNotice } from "../lib/notice";
import { reopen } from "../lib/reopen";
import { notePreview } from "../lib/snippet";
import { stashNotes } from "../lib/stash-notes";
import { writeStore } from "../lib/trash-store";
import { tileButton, tileGroup, tileText } from "../lib/tile-dom";
import { isProtectedTitle } from "../shared-utils";
import {
  INBOX_EMPTY_TEXT,
  addedLabel,
  effectiveInboxTags,
  isInboxCandidate,
  listInboxTitles,
  listSnoozedTitles,
  pickedTags,
  savePickedTags,
  stringifyTags,
  tagProblem,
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
  makeTranscludeWidget(title: string, options: Record<string, unknown>): WidgetInstance;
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
  destroy(): void;
  findNextSiblingDomNode(): Element | null;
  parentDomNode?: Element | null;
  invokeAction(triggeringWidget: unknown, event: unknown): boolean;
  children: WidgetInstance[];
  destroyChildren(): void;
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
  writeStore(wiki, store);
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
            selected = next;
            draw();
          },
          creatable: true,
          createProblem: tagProblem,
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
    // Many tags scroll inside the field, so its input and some of the list stay in the window.
    const room = (above ? rect.top : window.innerHeight - rect.bottom) - 14;
    pop.style.setProperty("--multi-select-max-h", `${Math.max(72, room - 130)}px`);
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

/** Keeps the note in Inbox, hidden until `untilIso`. With no time, it shows there now. */
function triageSnooze(wiki: Wiki, title: string, untilIso?: string): void {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const fields = { ...(tiddler.fields ?? {}) };
  const tags = effectiveInboxTags(fields);
  if (!tags.includes(INBOX_LABEL)) tags.push(INBOX_LABEL);
  fields.tag = stringifyTags(tags);
  fields[SNOOZE_UNTIL_FIELD] = untilIso;
  wiki.addTiddler(new $tw.Tiddler(fields));
}

const inboxState = (fields: Record<string, unknown>): string =>
  JSON.stringify([fields.tag, fields[SNOOZE_UNTIL_FIELD]]);

/**
 * Runs `apply` on each note, closes it, and says `message` with an Undo of both. If that closes the
 * last open note, `widget` opens Inbox.
 */
function triage(
  wiki: Wiki,
  storyTitle: string,
  titles: string[],
  message: string,
  apply: (title: string) => void,
  widget?: WidgetInstance,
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
  const written = new Map(before.map(({ title }) => [title, inboxState(wiki.getTiddler(title)!.fields)]));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  if (!before.length) return;
  // Only what `apply` changed, so that Undo keeps later edits.
  const changed = before.map(({ title, fields }) => {
    const names = Object.keys({ ...fields, ...wiki.getTiddler(title)?.fields });
    const differs = (name: string) => String(fields[name]) !== String(wiki.getTiddler(title)?.fields[name]);
    return { title, state: Object.fromEntries(names.filter(differs).map((name) => [name, fields[name]])) };
  });
  const emptied = !!widget && story.length > 0 && !wiki.getTiddlerList(storyTitle).length;
  if (emptied) widget.dispatchEvent({ type: "tm-navigate", navigateTo: INBOX_VIEW_TITLE });
  const undo = () => {
    for (const { title, state } of changed) {
      const latest = wiki.getTiddler(title);
      // A state that changed since then is a later edit, which Undo keeps.
      if (!latest || inboxState(latest.fields) !== written.get(title)) continue;
      wiki.addTiddler(new $tw.Tiddler(latest, state));
    }
    reopen(wiki, storyTitle, story, titles);
    if (emptied) removeTitleFromStoryList(wiki, storyTitle, INBOX_VIEW_TITLE);
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  };
  showNotice({ text: message, action: { label: "Undo", run: undo } });
}

/** Moves an open task to done while Org is on. True when a repeat opened it again. */
function finishTask(wiki: Wiki, title: string): boolean {
  const todo = () => String(wiki.getTiddler(title)?.fields.todo ?? "");
  const { done } = readTodoSequence(wiki.getTiddlerText(TODO_KEYWORDS_CONFIG, ""));
  if (!todo() || done.includes(todo()) || !$tw.wiki.isShadowTiddler("$:/plugins/tiddly-app-org/org.js")) return false;
  const action = "<$action-settodo $tiddler=<<card>> $state=<<state>>/>";
  $tw.rootWidget.invokeActionString(action, null, null, { card: title, state: done[0] });
  return !done.includes(todo());
}

function markDone(wiki: Wiki, storyTitle: string, titles: string[], widget?: WidgetInstance): void {
  const count = titles.filter((title) => wiki.getTiddler(title)).length;
  const message = count > 1 ? `Marked ${count} notes done` : "Marked done";
  triage(
    wiki,
    storyTitle,
    titles,
    message,
    (title) => {
      if (!finishTask(wiki, title)) triageToArchive(wiki, title);
    },
    widget,
  );
}

function snooze(wiki: Wiki, storyTitle: string, titles: string[], until: string, widget?: WidgetInstance): void {
  const message = `Snoozed until ${whenLabel(until)}`;
  triage(wiki, storyTitle, titles, message, (title) => triageSnooze(wiki, title, until), widget);
}

function backToInbox(wiki: Wiki, storyTitle: string, titles: string[]): void {
  triage(wiki, storyTitle, titles, "Moved back to Inbox", (title) => triageSnooze(wiki, title));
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
  markDone(wiki, this.storyTitle, allowed, this);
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
  snooze(wiki, this.storyTitle, allowed, until, this);
  return true;
};

/** How many lines are drawn at first, and how many more each Show more adds. */
const PAGE_SIZE = 100;

/** Outlives the widget, so the Inbox comes back where you left it. Another wiki loads in a new iframe. */
const place: {
  tab: "inbox" | "snoozed";
  expanded: Set<string>;
  opened?: { title: string; index: number };
  /** How many lines Show more has reached, and the last one drawn. */
  limit: number;
  last: string;
} = {
  tab: "inbox",
  expanded: new Set(),
  limit: PAGE_SIZE,
  last: "",
};

/** Scrolls to the line that a note was opened from, or to the line now at its position. */
function scrollToOpened(container: HTMLElement): void {
  const opened = place.opened;
  if (!opened) return;
  place.opened = undefined;
  container.dataset.keptPlace = "";
  // Expanded notes draw after this, so the line stays centred while the list grows, until you act.
  const observer = new ResizeObserver(() => {
    const items = Array.from(container.querySelectorAll<HTMLElement>(".tiddly-inbox-list > li"));
    const item = items.find((li) => li.dataset.tiddlyTitle === opened.title) ?? items[opened.index] ?? items.at(-1);
    item?.scrollIntoView({ block: "center" });
  });
  observer.observe(container);
  const stop = () => observer.disconnect();
  setTimeout(stop, 2000);
  for (const type of ["wheel", "pointerdown", "keydown"]) {
    window.addEventListener(type, stop, { capture: true, once: true });
  }
}

function renderNote(manager: InboxManager, title: string, body: HTMLElement): void {
  const content = document.createElement("div");
  body.appendChild(content);
  const view = manager.wiki.makeTranscludeWidget("$:/core/ui/ViewTemplate/body", {
    document,
    parentWidget: manager,
    importPageMacros: true,
    variables: {
      currentTiddler: title,
      storyTiddler: title,
      "tiddly-reading": "yes",
      "folded-state": "$:/temp/tiddly-inbox/folded",
    },
  });
  // Each note has a box of its own, so a redraw inside one must not insert before a widget of the next.
  view.findNextSiblingDomNode = () => null;
  manager.children.push(view);
  manager.notes.set(title, view);
  view.render(content, null);
  renderNoteFoot(manager, title, body);
}

function renderNoteFoot(manager: InboxManager, title: string, body: HTMLElement): void {
  const foot = document.createElement("div");
  foot.className = "tiddly-inbox-foot";
  for (const tag of tagsToList(manager.wiki.getTiddler(title)?.fields.tags).filter((t) => !t.startsWith("$:/"))) {
    const chip = document.createElement("span");
    chip.className = "tiddly-inbox-chip";
    chip.textContent = tag;
    foot.appendChild(chip);
  }
  const open = document.createElement("button");
  open.type = "button";
  open.className = "tiddly-inbox-open";
  open.textContent = "Open note";
  open.dataset.inboxKey = "Open note";
  open.onclick = () => {
    const item = open.closest("li")!;
    place.opened = { title, index: Array.from(item.parentElement!.children).indexOf(item) };
    manager.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  };
  foot.appendChild(open);
  body.querySelector(":scope > .tiddly-inbox-foot")?.remove();
  body.appendChild(foot);
}

function focusInItem(container: HTMLElement, title: string | undefined, key: string): void {
  const scope = title
    ? Array.from(container.querySelectorAll("li")).find((item) => item.dataset.tiddlyTitle === title)
    : container;
  scope?.querySelector<HTMLElement>(`[data-inbox-key="${key}"]`)?.focus({ preventScroll: true });
}

/** The tag picker lives in `body`, so the item it belongs to is marked until the picker is gone. */
function keepActionsWhilePicking(manager: InboxManager, container: HTMLElement, item: HTMLElement): void {
  const picker = document.querySelector<HTMLElement>(".tiddly-inbox-tag-popover");
  if (!picker) return;
  const rightmost = window.innerWidth - picker.offsetWidth - 8;
  picker.style.left = `${Math.max(8, Math.min(parseFloat(picker.style.left), rightmost))}px`;
  manager.picking = item.dataset.tiddlyTitle;
  item.dataset.picking = "";
  new MutationObserver((_records, observer) => {
    if (picker.isConnected) return;
    observer.disconnect();
    if (document.querySelector(".tiddly-inbox-tag-popover")) return;
    manager.picking = undefined;
    container.querySelector("li[data-picking]")?.removeAttribute("data-picking");
  }).observe(document.body, { childList: true });
}

/** A redraw replaces the buttons, so one between press and release would lose the click. */
function holdRedrawsWhilePressed(manager: InboxManager, container: HTMLElement): void {
  // A press that opens the context menu may never send pointerup.
  const ends = ["pointerup", "pointercancel", "contextmenu", "keyup", "blur"];
  const release = (event: Event) => {
    // Each element's own blur passes here too.
    if (event.type === "blur" && event.target !== window) return;
    for (const type of ends) window.removeEventListener(type, release, true);
    // The click comes right after pointerup or keyup.
    setTimeout(() => {
      manager.pressed = false;
      if (manager.redrawHeld && container.isConnected) manager.rerender(container);
    });
  };
  const press = () => {
    manager.pressed = true;
    for (const type of ends) window.addEventListener(type, release, true);
  };
  container.addEventListener("pointerdown", press);
  container.addEventListener("keydown", (event) => {
    if (event.key === " ") press();
  });
}

interface InboxManager extends WidgetInstance {
  /** The drawn body of each expanded note. It stays in the page while the list changes around it. */
  notes: Map<string, WidgetInstance>;
  noteCount: number;
  picking?: string;
  pressed?: boolean;
  redrawHeld?: boolean;
  /** Everything the drawn page shows. A redraw that would show the same is left out. */
  drawn?: unknown[];
  /** When the page next changes by itself: a snooze ends, or the day does. */
  wakesAt?: number;
  clock?: ReturnType<typeof setTimeout>;
  rerender(container: HTMLElement): void;
  /** False when the page already shows what it would draw. */
  renderList(container: HTMLElement): boolean;
}
function InboxManagerWidget(this: InboxManager, parseTreeNode: unknown, options: unknown) {
  this.notes = new Map();
  this.noteCount = 0;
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
  holdRedrawsWhilePressed(this, container);
  scrollToOpened(container);
};

InboxManagerWidget.prototype.execute = function () {};

InboxManagerWidget.prototype.refresh = function (this: InboxManager, changedTiddlers: Record<string, boolean>) {
  this.refreshChildren(changedTiddlers);
  // The list reads notes and one setting. A draft is no note yet.
  const concerns =
    Date.now() >= this.wakesAt! ||
    Object.keys(changedTiddlers).some((title) =>
      title.startsWith("$:/") ? title === TODO_KEYWORDS_CONFIG : !this.wiki.getTiddler(title)?.fields["draft.of"],
    );
  if (concerns) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (this.pressed) this.redrawHeld = true;
    else if (container) this.rerender(container);
  }
  return false;
};

InboxManagerWidget.prototype.rerender = function (this: InboxManager, container: HTMLElement) {
  this.redrawHeld = false;
  const active = document.activeElement as HTMLElement | null;
  const focused = active && container.contains(active) ? active : null;
  const focusedTitle = focused?.closest("li")?.dataset.tiddlyTitle;
  if (!this.renderList(container)) return;
  if (focused?.dataset.inboxKey) focusInItem(container, focusedTitle, focused.dataset.inboxKey);
};

InboxManagerWidget.prototype.onDestroy = function (this: InboxManager) {
  clearTimeout(this.clock);
};

/** Redraws when the first snoozed note is due, or at midnight, when the dates read differently. */
function wakeLater(manager: InboxManager, container: HTMLElement, snoozed: string[]): void {
  const now = Date.now();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  manager.wakesAt = snoozed.reduce((first, title) => {
    const until = Date.parse(String(manager.wiki.getTiddler(title)?.fields[SNOOZE_UNTIL_FIELD]));
    return until > now && until < first ? until : first;
  }, midnight.getTime());
  clearTimeout(manager.clock);
  manager.clock = setTimeout(
    () => {
      if (!container.isConnected) return;
      if (manager.pressed) manager.redrawHeld = true;
      else manager.rerender(container);
    },
    manager.wakesAt - now + 1,
  );
}

/** Each save gives a note a new `modified` date, which the list does not show. */
function looksSame(now: unknown, drawn: unknown): boolean {
  if (now === drawn) return true;
  const note = now as { isEqual?(other: unknown, exclude: string[]): boolean } | undefined;
  return Boolean(drawn && note?.isEqual?.(drawn, ["modified"]));
}

InboxManagerWidget.prototype.renderList = function (this: InboxManager, container: HTMLElement) {
  const wiki = this.wiki;
  const storyTitle = "$:/StoryList";
  const tab = place.tab;
  const inboxTitles = listInboxTitles(wiki);
  const snoozedTitles = listSnoozedTitles(wiki);
  const titles = [...new Set(tab === "inbox" ? inboxTitles : snoozedTitles)];
  // A change can push the last line past the limit. Keep it, with its focus and expanded note.
  const pushed = titles.indexOf(place.last);
  const shown = titles.slice(0, pushed >= place.limit && pushed < place.limit + PAGE_SIZE ? pushed + 1 : place.limit);
  place.last = shown.at(-1) ?? "";
  const dates = shown.map((title) => {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    return tab === "inbox" ? addedLabel(fields.created) : `Back ${whenLabel(String(fields[SNOOZE_UNTIL_FIELD]))}`;
  });
  wakeLater(this, container, snoozedTitles);
  // A changed note is a new object, so this also sees a new preview or tag.
  const drawn = [
    tab,
    inboxTitles.length,
    snoozedTitles.length,
    shown.length,
    wiki.getTiddlerText(TODO_KEYWORDS_CONFIG, ""),
    ...titles,
    ...shown.map((title) => wiki.getTiddler(title)),
    ...dates,
  ];
  if (drawn.length === this.drawn?.length && drawn.every((value, i) => looksSame(value, this.drawn![i]))) return false;
  this.drawn = drawn;

  // Taking a note out of the page, even for a moment, loses the reader's place in it.
  const oldList = container.querySelector<HTMLUListElement>(":scope > ul");
  const kept = new Map<string, HTMLElement>();
  for (const item of Array.from(oldList?.children ?? []) as HTMLElement[]) {
    const title = item.dataset.tiddlyTitle!;
    if (place.expanded.has(title) && this.notes.has(title) && shown.includes(title)) kept.set(title, item);
    else item.remove();
  }
  for (const [title, view] of this.notes) {
    if (kept.has(title)) continue;
    view.destroy();
    this.children.splice(this.children.indexOf(view), 1);
    this.notes.delete(title);
  }
  for (const node of Array.from(container.children)) if (node !== oldList) node.remove();

  const tabRow = document.createElement("div");
  tabRow.setAttribute("role", "tablist");
  tabRow.setAttribute("aria-label", "Inbox views");
  tabRow.className = "river-tabs";
  tabRow.style.cssText = "display:inline-flex;margin-bottom:12px;";

  const rerender = () => this.rerender(container);

  const mkTab = (id: "inbox" | "snoozed", label: string) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", tab === id ? "true" : "false");
    btn.textContent = label;
    btn.className = "river-tab" + (tab === id ? " active" : "");
    btn.style.cssText = "border:0;cursor:pointer;font-family:inherit;" + (tab === id ? "" : "background:transparent;");
    btn.dataset.inboxKey = `tab-${id}`;
    btn.onclick = () => {
      if (place.tab !== id) Object.assign(place, { tab: id, limit: PAGE_SIZE, last: "" });
      rerender();
    };
    return btn;
  };

  tabRow.dataset.tiddlyPart = "inbox:tabs";
  tabRow.appendChild(mkTab("inbox", "Inbox"));
  tabRow.appendChild(mkTab("snoozed", "Snoozed"));
  container.insertBefore(tabRow, oldList);

  const titleEl = document.createElement("p");
  if (tab === "snoozed") {
    titleEl.textContent = `${snoozedTitles.length} snoozed item${snoozedTitles.length === 1 ? "" : "s"}`;
  } else if (inboxTitles.length === 0) {
    titleEl.textContent = INBOX_EMPTY_TEXT;
  } else {
    titleEl.textContent = `${inboxTitles.length} item${inboxTitles.length === 1 ? "" : "s"} in inbox`;
  }
  titleEl.style.cssText = "margin:0;color:var(--foreground);";
  titleEl.dataset.tiddlyPart = "inbox:count";
  const head = document.createElement("div");
  head.className = "tiddly-inbox-head";
  head.appendChild(titleEl);
  if (tab === "inbox" && titles.length > 1) {
    const all = document.createElement("button");
    all.type = "button";
    all.className = "tc-btn";
    // It marks the lines that are not drawn too, so it says how many there are.
    all.textContent = shown.length < titles.length ? `Mark all ${titles.length} done` : "Mark all done";
    all.dataset.inboxKey = "Mark all done";
    all.onclick = () => {
      // A listed note can have been snoozed or deleted since the list was drawn.
      const now = new Date().toISOString();
      const listed = titles.filter((title) => isInboxCandidate(wiki, title, now));
      markDone(wiki, storyTitle, listed);
      rerender();
      focusInItem(container, undefined, `tab-${tab}`);
    };
    head.appendChild(all);
  }
  container.insertBefore(head, oldList);
  if (!titles.length) {
    oldList?.remove();
    return true;
  }

  const list = oldList ?? document.createElement("ul");
  list.className = "tiddly-inbox-list";
  list.dataset.tiddlyPart = "inbox:list";
  container.appendChild(list);

  const advance = (index: number, action: () => void) => {
    const next = titles[index + 1] ?? titles[index - 1];
    // A list that grew past the limit keeps its length, so the next line is drawn and can take the focus.
    if (index === shown.length - 1) place.last = next;
    action();
    rerender();
    if (container.querySelector("li")) focusInItem(container, next, "toggle");
    else focusInItem(container, undefined, `tab-${tab}`);
  };

  let cursor = list.firstElementChild;
  shown.forEach((title, index) => {
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) return;
    const old = kept.get(title);
    const item = old ?? document.createElement("li");
    item.dataset.tiddlyPart = "inbox:item";
    item.dataset.tiddlyTitle = title;
    if (this.picking === title) item.dataset.picking = "";
    const row = document.createElement("div");
    row.className = "tiddly-inbox-row";

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "tiddly-inbox-toggle";
    toggle.dataset.inboxKey = "toggle";
    const name = document.createElement("span");
    name.className = "tiddly-inbox-title";
    name.textContent = title;
    const preview = document.createElement("span");
    preview.className = "tiddly-inbox-preview";
    preview.textContent = notePreview(tiddler.fields ?? {}).slice(0, 220) || "(No text)";
    toggle.append(name, " ", preview);
    if (dates[index]) {
      const date = document.createElement("span");
      date.className = tab === "inbox" ? "tiddly-inbox-date" : "tiddly-inbox-back";
      date.textContent = dates[index];
      toggle.append(" ", date);
    }

    const body = old?.querySelector<HTMLElement>(":scope > .tiddly-inbox-note") ?? document.createElement("div");
    body.id ||= `tiddly-inbox-note-${this.noteCount++}`;
    body.className = "tiddly-inbox-note";
    toggle.setAttribute("aria-controls", body.id);
    const show = (open: boolean) => {
      toggle.setAttribute("aria-expanded", String(open));
      item.toggleAttribute("data-open", open);
      body.hidden = !open;
    };
    toggle.onclick = () => {
      const open = !place.expanded.has(title);
      show(open);
      if (open) {
        place.expanded.add(title);
        renderNote(this, title, body);
      } else {
        place.expanded.delete(title);
        this.drawn = undefined;
        rerender();
      }
    };

    const actions = document.createElement("div");
    actions.className = "tiddly-inbox-actions";
    const mkBtn = (label: string, icon: IconNode, onClick: () => void, danger?: boolean) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.title = label;
      b.dataset.inboxKey = label;
      b.appendChild(createIcon(icon, { width: 16, height: 16, "aria-hidden": "true" }));
      // The stylesheet hides these until the row is used. A class keeps that rule from restyling the whole page.
      const quiet = ["Trash", "Snooze", "Tags"].includes(label) ? " tiddly-inbox-quiet" : "";
      b.className = "tc-btn-invisible" + quiet + (danger ? " tc-popup-keep" : "");
      b.onclick = onClick;
      return b;
    };

    actions.appendChild(
      mkBtn("Trash", Trash2, () => advance(index, () => moveTitlesToTrash(wiki, storyTitle, [title])), true),
    );
    const tagBtn = mkBtn("Tags", Tag, () => {
      openTagPicker(wiki, title, tagBtn, rerender);
      keepActionsWhilePicking(this, container, item);
    });
    if (tab === "inbox") {
      const snoozeNote = () => snooze(wiki, storyTitle, [title], defaultSnoozeUntil());
      actions.appendChild(mkBtn("Snooze", AlarmClock, () => advance(index, snoozeNote)));
      actions.appendChild(tagBtn);
    } else {
      // Not one of the labels the stylesheet hides: bringing a note back is what this tab is for.
      actions.appendChild(tagBtn);
      actions.appendChild(
        mkBtn("Back to inbox", Inbox, () => advance(index, () => backToInbox(wiki, storyTitle, [title]))),
      );
    }
    actions.appendChild(mkBtn("Done", Check, () => advance(index, () => markDone(wiki, storyTitle, [title]))));

    row.append(toggle, actions);
    if (old) {
      old.firstElementChild!.replaceWith(row);
      renderNoteFoot(this, title, body);
    } else {
      item.append(row, body);
    }
    if (item === cursor) cursor = item.nextElementSibling;
    else list.insertBefore(item, cursor);
    show(place.expanded.has(title));
    if (!old && place.expanded.has(title)) renderNote(this, title, body);
  });

  if (shown.length === titles.length) return true;
  const more = document.createElement("div");
  more.className = "tiddly-inbox-head tiddly-inbox-more";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tc-btn";
  button.textContent = `Show more (${titles.length - shown.length} left)`;
  button.dataset.inboxKey = "Show more";
  button.onclick = () => {
    place.limit = shown.length + PAGE_SIZE;
    rerender();
    // The button moves down or goes, so the focus goes to the title of the first new line.
    list.children[shown.length]?.querySelector<HTMLElement>("[aria-expanded]")?.focus({ preventScroll: true });
  };
  more.appendChild(button);
  container.appendChild(more);
  return true;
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

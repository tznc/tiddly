/**
 * Trash action widgets + trash manager UI for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-trash/trash.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  config: { contentTypeInfo: Record<string, { encoding?: string } | undefined> };
  utils: {
    each<T>(
      collection: Record<string, T> | T[] | null | undefined,
      callback: (value: T, key: string | number) => void,
    ): void;
    stringifyDate(value: Date): string;
    stringifyList(values: string[]): string;
    parseStringArray(value: string): string[] | null;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

import {
  TRASH_STORE_TITLE,
  type TrashStoreV1,
  isReadable,
  listTrashedTitles,
  parseStore,
  removeTitles,
  TRASH_VIEW_TITLE,
  uniqueRestoreTitle,
} from "./trash-core";
import { followCanvasRestore } from "../tiddly-canvas/canvas-wiki";
import { stashNotes } from "../lib/stash-notes";
import { DAMAGED_TRASH_PREFIX, writeStore } from "../lib/trash-store";
import { repointCard } from "../lib/tree-family";
import { confirmInWiki } from "../lib/confirm";
import { showNotice } from "../lib/notice";
import { reopen } from "../lib/reopen";
import { notePreview } from "../lib/snippet";
import { parseTwList } from "../shared-tags";
import { isProtectedTitle } from "../shared-utils";
import { isDashboard, isStartPage, setStartPage } from "../tiddly-dashboard/dashboard-actions";
import { TREE_ROOT_FIELD, TREE_ROOT_TAG } from "../tiddly-tree/tree-core";
import { HOME_VIEW_TITLE } from "../../template-src/shell-home";
import { whenLabel } from "../tiddly-inbox/inbox-core";
import { ArchiveRestore, createElement as createIcon, type IconNode, Trash2 } from "lucide";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  getTiddlerList(title: string, field?: string): string[];
  addTiddler(tiddler: unknown): void;
  deleteTiddler(title: string): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  isDraftModified(title: string): boolean;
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

/** The title a note had when it was trashed, and the one it came back under. */
interface Restored {
  key: string;
  from: string;
  to: string;
  /** Title of the draft that came back with it. */
  draft?: string;
}

/** How many rows are drawn at first, and how many more each Show more adds. */
const PAGE_SIZE = 100;

/** For each search, how many rows Show more has reached and the last of them. Outlives the widget. */
const reached = new Map<string, { limit: number; last: string }>();

interface TrashManager extends WidgetInstance {
  /** The store and the damaged copies as drawn. A redraw that would show the same is left out. */
  drawn?: string;
  /** The search this copy of the view drew last. */
  query?: string;
  rerender(container: HTMLElement): void;
  selected: Record<string, boolean>;
  search: HTMLInputElement;
  list: HTMLElement;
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

type Trashed = TrashStoreV1["items"][string];

/** "3 cards": what went to Trash inside these entries, without unsaved drafts. "" when there is nothing. */
function cardCount(entries: Trashed[]): string {
  const count = entries.flatMap(({ cards = [] }) => cards).filter((card) => !card["draft.of"]).length;
  return count ? `${count} card${count === 1 ? "" : "s"}` : "";
}

/** What the search matched, a tree card's tree, the cards that went with the note, its first words, then its tags. */
function previewLine(entry: Trashed, matched = ""): HTMLElement {
  const { fields } = entry;
  const span = (text: string, className = "") => {
    const el = document.createElement("span");
    el.textContent = text;
    el.className = className;
    return el;
  };
  const line = document.createElement("div");
  line.className = "tiddly-trash-preview";
  const tree = fields[TREE_ROOT_FIELD];
  const cards = cardCount([entry]);
  const words = [tree && `in ${tree}`, cards && `+ ${cards}`, notePreview(fields).slice(0, 200)].filter(Boolean);
  if (matched) line.appendChild(span(matched, "tiddly-trash-preview-match"));
  line.appendChild(span(words.join(" · ") || "(No text)"));
  const tags = ($tw.utils.parseStringArray(fields.tags ?? "") ?? []).filter((tag) => !tag.startsWith("$:/"));
  if (tags.length) {
    const chips = span("", "tiddly-trash-preview-tags");
    chips.append(...tags.map((tag) => span(tag)));
    line.appendChild(chips);
  }
  return line;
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

type Draft = NonNullable<ReturnType<Wiki["getTiddler"]>>;

function moveTitlesToTrash(wiki: Wiki, storyTitle: string, titles: string[], drafts: Draft[] = []): void {
  const before = readStore(wiki);
  const story = wiki.getTiddlerList(storyTitle);
  const { store, removed } = stashNotes(before, wiki, titles, tiddlerFieldsToSerializable);
  const keys = Object.keys(store.items).filter((key) => !Object.keys(before.items).includes(key));
  for (const draft of drafts) {
    if (!wiki.isDraftModified(String(draft.fields.title))) continue;
    const edited = keys.find((key) => store.items[key].fields.title === draft.fields["draft.of"]);
    const unsaved = { ...tiddlerFieldsToSerializable(draft.fields), title: String(draft.fields.title) };
    if (edited) store.items[edited] = { ...store.items[edited], draft: unsaved };
  }
  const start = keys.find((key) => {
    const title = String(store.items[key].fields.title);
    return isDashboard(wiki, title) && isStartPage(wiki, title);
  });
  if (start) store.items[start] = { ...store.items[start], start: true };
  const wasAlone = story.length === 1 && isDashboard(wiki, story[0]) && removed.includes(story[0]);
  if (removed.length) writeStore(wiki, store);
  if (start) setStartPage(wiki, HOME_VIEW_TITLE);
  // A page without a tiddler has nothing to keep, so trashing it only closes it.
  for (const title of new Set([...titles, ...removed])) removeTitleFromStoryList(wiki, storyTitle, title);
  for (const title of removed) wiki.deleteTiddler(title);
  for (const draft of drafts) {
    removeTitleFromStoryList(wiki, storyTitle, String(draft.fields.title));
    wiki.deleteTiddler(String(draft.fields.title));
  }
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  if (!keys.length) return;
  const what = keys.length === 1 ? `“${short(String(store.items[keys[0]].fields.title))}”` : `${keys.length} notes`;
  const undo = () => {
    // A new note may have taken the title since: the draft would then save over it.
    const back = drafts.filter((draft) => !wiki.getTiddler(String(draft.fields["draft.of"])));
    const restored = restoreTitles(wiki, storyTitle, keys, false);
    // Home took the place of a dashboard that was open on its own.
    const [shown, ...others] = wiki.getTiddlerList(storyTitle);
    if (wasAlone && shown === HOME_VIEW_TITLE && !others.length) removeTitleFromStoryList(wiki, storyTitle, shown);
    const unsaved = restored.flatMap((note) => note.draft ?? []);
    for (const draft of back) wiki.addTiddler(draft);
    reopen(wiki, storyTitle, story, [
      ...new Set([...removed, ...unsaved, ...back.map((draft) => String(draft.fields.title))]),
    ]);
  };
  showNotice({ text: `Moved ${what} to Trash`, action: { label: "Undo", run: undo } });
}

/** Opens a restored note as a link would, so the river goes to it in every viewing style. */
function openRestored(wiki: Wiki, storyTitle: string, title: string): void {
  new $tw.Story({ wiki, storyTitle }).navigateTiddler(title);
  wiki.addToHistory(title);
}

/** The title for a notice. A long one loses its middle, because its end can tell two notes apart. */
function short(title: string): string {
  const chars = [...title];
  return chars.length > 64 ? `${chars.slice(0, 40).join("").trimEnd()}…${chars.slice(-20).join("")}` : title;
}

/** Puts trashed notes back with their tree cards. A title that is taken gets a new one, and the cards follow it. */
function restoreTitles(wiki: Wiki, storyTitle: string, titles: string[], open = true): Restored[] {
  const restored: Restored[] = [];
  let store = readStore(wiki);
  const existing = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
  for (const key of titles) {
    const entry = store.items[key];
    if (!entry) continue;
    const renamed = new Map<string, string>();
    const claim = (title: string) => {
      const free = uniqueRestoreTitle(title, existing);
      existing.add(free);
      renamed.set(title, free);
      return free;
    };
    const title = entry.fields.title || key;
    const target = claim(title);
    const cards = entry.cards ?? [];
    for (const card of cards) claim(String(card.title));
    for (const card of cards) {
      wiki.addTiddler(new $tw.Tiddler(card, { title: renamed.get(String(card.title)) }, repointCard(card, renamed)));
    }
    followCanvasRestore(entry.fields.tags, title, target);
    wiki.addTiddler(new $tw.Tiddler(entry.fields, { title: target }));
    if (entry.start && isStartPage(wiki, HOME_VIEW_TITLE)) setStartPage(wiki, target);
    let draft: string | undefined;
    if (entry.draft) {
      draft = claim(String(entry.draft.title));
      const named = entry.draft["draft.title"];
      const pointers = { title: draft, "draft.of": target, "draft.title": named === title ? target : named };
      wiki.addTiddler(new $tw.Tiddler(entry.draft, pointers));
    }
    restored.push({ key, from: title, to: target, draft });
    if (open) openRestored(wiki, storyTitle, draft ?? target);
    store = removeTitles(store, [key]);
  }
  writeStore(wiki, store);
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return restored;
}

/** Says what came back, and why when a name is new. */
function restoredText(restored: Restored[]): string {
  const count = restored.length;
  const renamed = restored.filter(({ from, to }) => from !== to).length;
  if (count === 1) {
    const [{ from, to }] = restored;
    return renamed
      ? `Restored as “${short(to)}”. Another note is already named “${short(from)}”.`
      : `Restored “${short(to)}”`;
  }
  if (!renamed) return `Restored ${count} notes`;
  if (renamed === count) return `${count} notes were restored under new names because their names were taken.`;
  const why = renamed === 1 ? "has a new name because its name was" : "have new names because their names were";
  return `Restored ${count} notes. ${renamed} ${why} taken.`;
}

/** The entries of trees that are still in Trash while a card of theirs is back. */
function treesLeftBehind(wiki: Wiki, restored: Restored[], before: TrashStoreV1): string[] {
  const { items } = readStore(wiki);
  const cards = restored.map(({ key }) => before.items[key].fields[TREE_ROOT_FIELD] ?? "");
  const roots = new Set(cards.filter((root) => root && !wiki.getTiddler(root)));
  // Newest first, so a tree that was trashed twice gives its last version.
  const trees = listTrashedTitles({ version: 1, items }).filter((key) =>
    parseTwList(items[key].fields.tags).includes(TREE_ROOT_TAG),
  );
  return [...roots].flatMap((root) => trees.find((key) => items[key].fields.title === root) ?? []);
}

/** Restores from the Trash list. The notes stay closed, so the next row is where the eye is. */
function restoreInPlace(wiki: Wiki, storyTitle: string, keys: string[]): void {
  const before = readStore(wiki);
  const restored = restoreTitles(wiki, storyTitle, keys, false);
  if (!restored.length) return;
  const openThem = () => {
    for (const { to, draft } of restored) {
      const title = [draft, to].find((each) => each && wiki.getTiddler(each));
      if (title) openRestored(wiki, storyTitle, title);
    }
  };
  const unsaved = restored.some(({ draft }) => draft) ? ". Unsaved changes are back too." : "";
  const what = restoredText(restored);
  const text = unsaved ? what.replace(/\.$/, "") + unsaved : what;
  const trees = treesLeftBehind(wiki, restored, before);
  if (!trees.length) return showNotice({ text, action: { label: "Open", run: openThem } });
  const [{ fields }] = trees.map((key) => before.items[key]);
  const left =
    trees.length > 1
      ? `${trees.length} of their trees are`
      : `${restored.length > 1 ? "The" : "Its"} tree “${short(fields.title ?? "")}” is`;
  showNotice({
    text: `${text.replace(/\.$/, "")}. ${left} still in Trash.`,
    action: {
      label: trees.length > 1 ? "Restore trees" : "Restore tree",
      run: () => restoreInPlace(wiki, storyTitle, trees),
    },
  });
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
  const requested = [...new Set(collectActionTitles(this.wiki, this, this.actionFilter, this.actionTiddler))];
  // The draft of a saved note stands for that note, and goes with it.
  const drafts: Draft[] = [];
  const notes = requested.map((title) => {
    const tiddler = this.wiki.getTiddler(title);
    const original = tiddler?.fields["draft.of"];
    if (!tiddler || typeof original !== "string" || isProtectedTitle(original) || !this.wiki.getTiddler(original))
      return title;
    drafts.push(tiddler);
    return original;
  });
  const titles = notes.filter((title) => !isProtectedTitle(title));
  if (titles.length) moveTitlesToTrash(this.wiki, this.storyTitle, titles, drafts);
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
  restoreTitles(wiki, this.storyTitle, titles);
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
  // The search field stays outside the list, which is rebuilt, so that it holds the focus.
  this.search = document.createElement("input");
  this.search.type = "search";
  this.search.placeholder = "Search trash";
  this.search.setAttribute("aria-label", "Search trash");
  this.list = document.createElement("div");
  this.search.oninput = () => this.renderList(this.list);
  container.append(this.search, this.list);
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderList(this.list);
};

TrashManagerWidget.prototype.execute = function () {
  /* selection persists across refresh */
};

/** What the list is drawn from. */
function trashSource(wiki: Wiki): string {
  const copies = wiki.filterTiddlers(`[all[tiddlers]prefix[${DAMAGED_TRASH_PREFIX}]]`);
  return [...copies, wiki.getTiddlerText(TRASH_STORE_TITLE, "")].join("\n");
}

TrashManagerWidget.prototype.refresh = function (this: TrashManager, changedTiddlers: Record<string, boolean>) {
  const isTrash = (title: string) => title === TRASH_STORE_TITLE || title.startsWith(DAMAGED_TRASH_PREFIX);
  // A click here has drawn its own change already.
  if (Object.keys(changedTiddlers).some(isTrash) && this.list && trashSource(this.wiki) !== this.drawn)
    this.rerender(this.list);
  return false;
};

/**
 * Redraws, and keeps the focus in the view. The focus never moves by itself to a control that Space or Enter acts
 * on: a row that is gone leaves it to the row now in its place.
 */
TrashManagerWidget.prototype.rerender = function (this: TrashManager, container: HTMLElement) {
  const all = (selector: string) => Array.from(container.querySelectorAll<HTMLElement>(selector));
  const controls = (row: Element) => Array.from(row.querySelectorAll<HTMLElement>("input, button"));
  const active = document.activeElement as HTMLElement | null;
  const focused = active && container.contains(active) ? active : null;
  const row = focused?.closest<HTMLElement>("tr[data-trash-key]");
  const index = row ? all("tr[data-trash-key]").indexOf(row) : -1;
  const control = row && focused ? controls(row).indexOf(focused) : -1;
  this.renderList(container);
  if (!focused || focused.isConnected) return;
  let target: HTMLElement | undefined;
  if (row) {
    const drawn = all("tr[data-trash-key]");
    const same = drawn.find((each) => each.dataset.trashKey === row.dataset.trashKey);
    target = same ? (controls(same)[control] ?? same) : drawn[Math.min(index, drawn.length - 1)];
  } else {
    target = all("[data-trash-button]").find((each) => each.dataset.trashButton === focused.dataset.trashButton);
  }
  target ??= this.search.hidden
    ? (container.querySelector<HTMLElement>(".tiddly-trash-empty") ?? undefined)
    : this.search;
  target?.focus({ preventScroll: true });
};

TrashManagerWidget.prototype.renderList = function (this: TrashManager, container: HTMLElement) {
  const wiki = this.wiki;
  this.drawn = trashSource(wiki);
  const store = readStore(wiki);
  const titles = listTrashedTitles(store);
  const self = this;
  const storyListTitle = "$:/StoryList";

  this.search.hidden = titles.length < 10;
  if (this.search.hidden) this.search.value = "";
  const query = this.search.value.trim().toLowerCase();
  // A second note with a taken title is stored under another key, which the user never sees.
  const nameOf = (key: string) => store.items[key]?.fields.title || key;
  const matches = ({ title: name, text, type }: Trashed["fields"]) =>
    ($tw.config.contentTypeInfo[type ?? ""]?.encoding === "base64" ? [name] : [name, text]).some((value) =>
      value?.toLowerCase().includes(query),
    );
  const noteMatches = (key: string) => matches({ ...store.items[key].fields, title: nameOf(key) });
  const cardMatch = (key: string) => store.items[key].cards?.find(matches);
  const shown = query ? titles.filter((key) => noteMatches(key) || cardMatch(key)) : titles;
  /** Names the card that a row is listed for, when the note itself does not match. */
  const reason = (key: string) =>
    query && !noteMatches(key) ? `matches card “${short(String(cardMatch(key)?.title))}”` : "";
  container.replaceChildren();

  const mkBtn = (label: string, onClick: () => void, danger?: boolean) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.dataset.trashButton = label;
    b.className = "tc-btn" + (danger ? " tc-popup-keep" : "");
    if (danger) b.dataset.variant = "destructive";
    b.onclick = onClick;
    return b;
  };

  const mkIconBtn = (icon: IconNode, onClick: () => void, danger?: boolean) => {
    const b = mkBtn("", onClick, danger);
    b.classList.replace("tc-btn", "tc-btn-invisible");
    b.appendChild(createIcon(icon, { width: 16, height: 16, "aria-hidden": "true" }));
    return b;
  };

  const toolbar = document.createElement("div");
  toolbar.className = "tiddly-trash-manager-toolbar";
  toolbar.style.cssText = "display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;";

  const selectedTitles = () => shown.filter((t) => self.selected[t]);

  /** Skips notes that left the trash since the user picked them. */
  const deleteForever = (picked: string[]) => {
    const st = readStore(wiki);
    const doomed = picked.filter((title) => st.items[title]);
    if (!doomed.length) return;
    writeStore(wiki, removeTitles(st, doomed));
    for (const title of doomed) delete self.selected[title];
    $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
    self.rerender(container);
  };

  const confirmDelete = async (title: string, action: string, picked: string[]) => {
    const at = picked.length === 1 ? store.items[picked[0]]?.trashedAt : undefined;
    // The time tells notes with one name apart.
    const cards = cardCount(picked.flatMap((key) => store.items[key] ?? []));
    const text = `${at ? `Deleted ${whenLabel(at)}. ` : ""}${cards && `This also deletes ${cards}. `}You cannot restore notes that are deleted from the trash.`;
    if (await confirmInWiki({ title, text, action })) deleteForever(picked);
  };

  const countOf = (picked: string[]) => `${picked.length} ${picked.length === 1 ? "note" : "notes"}`;
  const emptyTrash = mkBtn(
    "Empty trash",
    () => void confirmDelete(`Delete ${countOf(titles)} in the trash?`, "Empty trash", titles),
    true,
  );
  toolbar.appendChild(emptyTrash);

  /** Updates what depends on the ticks, without a rebuild that would lose the focus and the scroll. */
  const relabels: ((count: number) => void)[] = [];
  const showTicks = () => {
    const count = selectedTitles().length;
    // Hidden, not removed, so that the list stays under the pointer.
    emptyTrash.style.visibility = count > 1 ? "" : "hidden";
    for (const relabel of relabels) relabel(count);
  };

  for (const copy of wiki.filterTiddlers(`[all[tiddlers]prefix[${DAMAGED_TRASH_PREFIX}]]`)) {
    const line = document.createElement("div");
    line.className = "tiddly-trash-damaged";
    const words = document.createElement("span");
    words.textContent = `Trash was damaged. A copy from ${whenLabel(copy.slice(DAMAGED_TRASH_PREFIX.length))} is kept.`;
    const remove = async () => {
      const text = "Notes that are only in this copy are lost.";
      const agreed = await confirmInWiki({ title: "Delete the damaged copy forever?", text, action: "Delete forever" });
      if (agreed) wiki.deleteTiddler(copy);
    };
    const open = mkBtn("Open", () => openRestored(wiki, storyListTitle, copy));
    const forget = mkBtn("Delete copy", () => void remove(), true);
    open.dataset.trashButton = `Open ${copy}`;
    forget.dataset.trashButton = `Delete ${copy}`;
    line.append(words, open, forget);
    container.appendChild(line);
  }

  if (!titles.length) {
    const empty = document.createElement("p");
    empty.className = "tiddly-trash-empty";
    empty.tabIndex = -1;
    empty.textContent = isReadable(wiki.getTiddlerText(TRASH_STORE_TITLE, "") ?? "")
      ? "Trash is empty."
      : "Trash is damaged, so its notes cannot be shown. The next note you delete starts a new Trash, and a copy of this one is kept.";
    container.appendChild(empty);
    return;
  }

  container.appendChild(toolbar);

  if (!shown.length) {
    showTicks();
    const none = document.createElement("p");
    none.className = "tiddly-trash-empty";
    none.textContent = "No notes match";
    container.appendChild(none);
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

  // A new search starts at the first rows again. Each search has its own place, so copies of the view do not meet.
  if (this.query !== undefined && this.query !== query) reached.delete(query);
  this.query = query;
  const place = reached.get(query) ?? { limit: PAGE_SIZE, last: "" };
  reached.set(query, place);
  // A change can push the last row past the limit. Keep it, with its focus.
  const pushed = shown.indexOf(place.last);
  const { limit } = place;
  const page = shown.slice(0, pushed >= limit && pushed < limit + PAGE_SIZE ? pushed + 1 : limit);
  place.last = page.at(-1) ?? "";
  // A ticked row is always drawn: the buttons on a ticked row act on every one of them.
  const drawn = [...page, ...shown.slice(page.length).filter((key) => self.selected[key])];

  for (const title of drawn) {
    const name = nameOf(title);
    const row = document.createElement("tr");
    row.dataset.trashKey = title;
    // Focused by code after its neighbour goes: Space scrolls there, and Tab goes on into the row.
    row.tabIndex = -1;
    row.setAttribute("aria-label", `“${name}”`);
    const td0 = document.createElement("td");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "tiddly-trash-check";
    cb.checked = !!self.selected[title];
    cb.setAttribute("aria-label", `Select “${name}”`);
    cb.onchange = () => {
      if (cb.checked) self.selected[title] = true;
      else delete self.selected[title];
      showTicks();
    };
    td0.appendChild(cb);

    const td1 = document.createElement("td");
    td1.textContent = name;
    td1.appendChild(previewLine(store.items[title], reason(title)));

    const td2 = document.createElement("td");
    td2.style.cssText = "padding-right:8px;";
    const trashedAt = store.items[title]?.trashedAt ?? "";
    const when = whenLabel(trashedAt);
    if (when === trashedAt) td2.textContent = trashedAt;
    else {
      const time = document.createElement("time");
      time.dateTime = trashedAt;
      time.title = new Date(trashedAt).toLocaleString("en-US", { dateStyle: "full", timeStyle: "short" });
      time.textContent = when[0].toUpperCase() + when.slice(1);
      td2.appendChild(time);
    }

    const td3 = document.createElement("td");
    td3.style.cssText = "white-space:nowrap;text-align:right;";

    /** A ticked row acts for every ticked row in the list. */
    const picked = () => (cb.checked && selectedTitles().length > 1 ? selectedTitles() : [title]);

    const restore = mkIconBtn(ArchiveRestore, () => {
      const notes = picked();
      restoreInPlace(wiki, storyListTitle, notes);
      for (const note of notes) delete self.selected[note];
      self.rerender(container);
    });
    td3.appendChild(restore);

    const remove = mkIconBtn(
      Trash2,
      () => {
        const notes = picked();
        const what = notes.length > 1 ? countOf(notes) : `“${name}”`;
        void confirmDelete(`Delete ${what} forever?`, "Delete forever", notes);
      },
      true,
    );
    td3.appendChild(remove);

    relabels.push((count) => {
      const many = cb.checked && count > 1 ? `${count} selected notes` : "";
      restore.setAttribute("aria-label", many ? `Restore ${many}` : `Restore “${name}”`);
      restore.title = many ? `Restore ${many}` : "Restore";
      remove.setAttribute("aria-label", many ? `Delete ${many} forever` : `Delete “${name}” forever`);
      remove.title = many ? `Delete ${many} forever` : "Delete forever";
    });

    row.appendChild(td0);
    row.appendChild(td1);
    row.appendChild(td2);
    row.appendChild(td3);
    tbody.appendChild(row);
  }

  table.appendChild(tbody);
  container.appendChild(table);
  if (drawn.length < shown.length) {
    const more = mkBtn(`Show more (${shown.length - drawn.length} left)`, () => {
      reached.set(query, { limit: page.length + PAGE_SIZE, last: "" });
      self.rerender(container);
      // The button moves down or goes, so the focus goes to the first new row.
      const first = [...container.querySelectorAll<HTMLElement>("tr[data-trash-key]")].find(
        (row) => row.dataset.trashKey === shown[page.length],
      );
      first?.focus({ preventScroll: true });
    });
    more.dataset.trashButton = "more";
    more.style.cssText = "display:block;margin:12px auto 0;";
    container.appendChild(more);
  }
  showTicks();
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

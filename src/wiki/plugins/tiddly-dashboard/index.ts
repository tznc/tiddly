/**
 * Dashboard widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-dashboard/dashboard.js` (module-type: widget).
 *
 * A tiddler tagged `$:/tags/Dashboard` is a page of tiles, one `<$tile/>` for each (see `Tile` in
 * dashboard-core.ts). Home is the page that also shows every registered tile.
 *
 * Any tiddler (shadow or real) tagged `$:/tags/HomeWidget` is a "home widget" tile.
 * Plugins declare one to add a card to the Home grid without touching this file --
 * see `caption` / `home-widget-priority` / `tile-page` fields and the
 * `$:/tags/HomeWidgetHidden` per-widget show/hide toggle.
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: Wiki;
};

import React from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { __iconNode as chevronRightIcon } from "lucide-react/dist/esm/icons/chevron-right.js";
import { __iconNode as pinOffIcon } from "lucide-react/dist/esm/icons/pin-off.js";
import { __iconNode as pinIcon } from "lucide-react/dist/esm/icons/pin.js";
import { followRename } from "../lib/follow-rename";
import { lucideSvg } from "../lib/lucide-dom";
import { notePreview } from "../lib/snippet";
import { keepFocus, tileButton, tileGroup, tileText } from "../lib/tile-dom";
import { isProtectedTitle } from "../shared-utils";
import { parseTwList, stringifyTwList } from "../shared-tags";
import { TRASH_STORE_TITLE, TRASH_VIEW_TITLE, parseStore } from "../tiddly-trash/trash-core";
import {
  createDashboard,
  duplicateDashboard,
  isDashboard,
  isStartPage,
  removeTile,
  renameDashboard,
  resetHome,
  saveTiles,
  setStartPage,
  startPage,
  START_TITLE,
} from "./dashboard-actions";
import {
  findDashboard,
  homeTiles,
  moveItem,
  parseLinks,
  readTiles,
  changeTile,
  type Tile,
  type TileLink,
} from "./dashboard-core";
import { dragCorner, dragTile, showShape, type TileShape } from "./drag-tile";
import { DashboardHeader } from "./header";
import { tileChoices } from "./tile-choices";
import {
  computeHomeSections,
  HOME_PINNED_FIELD,
  HOME_PINNED_VALUE,
  HOME_TITLE,
  HOME_VIEW_TITLE,
  HOME_WIDGET_HIDDEN_TAG,
  HOME_WIDGET_PRIORITY_FIELD,
  HOME_WIDGET_TAG,
  TILE_PAGE_FIELD,
  type HomeCandidate,
} from "../../template-src/shell-home";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  addTiddler(tiddler: unknown): void;
  addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  deleteTiddler?(title: string): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  parseFilter(filter: string): unknown;
  getTiddlerList(title: string, field?: string): string[];
  getShadowSource(title: string): string | null;
  getSubTiddler(plugin: string, title: string): { fields: Record<string, unknown> } | undefined;
  tiddlerExists(title: string): boolean;
  isShadowTiddler(title: string): boolean;
  makeTranscludeWidget(
    title: string,
    options?: Record<string, unknown>,
  ): {
    render(parent: Element, nextSibling: Element | null): void;
    refresh(changedTiddlers: Record<string, boolean>): boolean;
    destroy?(): void;
  };
};

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  dispatchEvent(event: Record<string, unknown>): void;
  makeChildWidget(parseTreeNode: unknown): ChildWidget;
  getVariable(name: string): string | undefined;
  parentWidget?: WidgetInstance;
  parseTreeNode: { children?: [] };
  domNodes: Element[];
  parentDomNode?: Element | null;
  wiki: Wiki;
}

interface ChildWidget {
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changedTiddlers: Record<string, boolean>): boolean;
  destroy?(): void;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

/** Opening a note from a dashboard replaces the dashboard. */
function removeDashboardsFromStoryList(wiki: Wiki, storyTitle: string): void {
  const storyList = wiki.getTiddlerList(storyTitle);
  const next: string[] = [];
  let changed = false;
  for (const t of storyList) {
    if (isDashboard(wiki, t)) {
      changed = true;
      continue;
    }
    next.push(t);
  }
  if (!changed) return;
  const storyTiddler = wiki.getTiddler(storyTitle);
  wiki.addTiddler(new $tw.Tiddler({ title: storyTitle }, storyTiddler, { list: next }));
}

// ─── Notes widget: recent + pinned notes, Google-Keep style ───────────────────

const NOTES_CARD_TITLE = "$:/plugins/tiddly-home/widgets/notes";
/** The one system tiddler that a note's preview reads: the keywords that an Org preview leaves out. */
const PREVIEW_CONFIG_TITLE = "$:/config/tiddly-org/todo-keywords";

interface NotesHomeInstance extends WidgetInstance {
  /** The cards on screen, as a string. */
  drawn?: string;
  redraw(container: HTMLElement, sections?: NoteSections): void;
  renderNotes(container: HTMLElement, sections?: NoteSections): void;
}

function NotesHomeWidget(this: NotesHomeInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
NotesHomeWidget.prototype = new Widget(undefined, undefined);

NotesHomeWidget.prototype.render = function (this: NotesHomeInstance, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "home-notes-widget";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderNotes(container);
};

NotesHomeWidget.prototype.execute = function () {};

NotesHomeWidget.prototype.refresh = function (this: NotesHomeInstance, changedTiddlers: Record<string, boolean>) {
  // It lists no system tiddlers.
  const significant = Object.keys(changedTiddlers).some(
    (title) => !title.startsWith("$:/") || title === PREVIEW_CONFIG_TITLE,
  );
  const container = this.domNodes[0] as HTMLElement | undefined;
  if (!significant || !container) return false;
  const sections = noteSections(this.wiki);
  if (JSON.stringify(sections) !== this.drawn) this.redraw(container, sections);
  return false;
};

NotesHomeWidget.prototype.redraw = function (this: NotesHomeInstance, container: HTMLElement, sections?: NoteSections) {
  keepFocus(container, () => {
    container.replaceChildren();
    this.renderNotes(container, sections);
  });
};

function listNoteCandidates(wiki: Wiki): HomeCandidate[] {
  const titles = wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]");
  return titles
    .filter((title) => !isProtectedTitle(title) && !isDashboard(wiki, title))
    .map((title) => {
      const fields = wiki.getTiddler(title)?.fields ?? {};
      return {
        title,
        modified: fields.modified,
        created: fields.created,
        draftOf: fields["draft.of"],
        pinned: fields[HOME_PINNED_FIELD],
      };
    });
}

type NoteSections = ReturnType<typeof noteSections>;

/** What the Notes card shows. */
function noteSections(wiki: Wiki) {
  const { pinned, recent } = computeHomeSections(listNoteCandidates(wiki));
  const withText = (title: string) => ({
    title,
    text: notePreview(wiki.getTiddler(title)?.fields ?? {}).slice(0, 200) || "(No text)",
  });
  return { pinned: pinned.map(withText), recent: recent.map(withText) };
}

function toggleNotePinned(wiki: Wiki, title: string): void {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return;
  const fields: Record<string, unknown> = { ...tiddler.fields };
  if (String(fields[HOME_PINNED_FIELD] ?? "") === HOME_PINNED_VALUE) {
    delete fields[HOME_PINNED_FIELD];
  } else {
    fields[HOME_PINNED_FIELD] = HOME_PINNED_VALUE;
  }
  wiki.addTiddler(new $tw.Tiddler(fields));
}

NotesHomeWidget.prototype.renderNotes = function (
  this: NotesHomeInstance,
  container: HTMLElement,
  sections = noteSections(this.wiki),
) {
  const wiki = this.wiki;
  const { pinned, recent } = sections;
  this.drawn = JSON.stringify(sections);
  const mkCard = ({ title, text }: { title: string; text: string }, isPinned: boolean): HTMLElement => {
    const card = document.createElement("div");
    card.className = "home-note-card" + (isPinned ? " home-note-card-pinned" : "");
    const openBtn = tileButton(title, () => this.dispatchEvent({ type: "tm-navigate", navigateTo: title }));
    openBtn.className = "home-note-open";

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "home-note-pin-btn";
    pinBtn.setAttribute("aria-label", isPinned ? "Unpin note" : "Pin note to top of Home");
    pinBtn.dataset.focusKey = `pin:${title}`;
    pinBtn.title = isPinned ? "Unpin" : "Pin to top";
    pinBtn.append(lucideSvg(isPinned ? pinOffIcon : pinIcon));
    pinBtn.onclick = () => {
      toggleNotePinned(wiki, title);
      this.redraw(container);
    };

    card.append(openBtn, tileText(text), pinBtn);
    return card;
  };

  const addSection = (label: string, notes: typeof pinned, isPinned: boolean) => {
    container.appendChild(tileText(label));
    const grid = document.createElement("div");
    grid.className = `home-note-grid home-note-grid-${isPinned ? "pinned" : "recent"}`;
    grid.append(...notes.map((note) => mkCard(note, isPinned)));
    container.appendChild(grid);
  };

  if (pinned.length > 0) addSection("Pinned", pinned, true);
  if (recent.length > 0) addSection("Recent", recent, false);
  if (pinned.length + recent.length === 0) container.appendChild(tileText("No notes yet."));
};

// ─── Dashboard: Home, or the tiles listed inside the widget ───────────────────

const MAX_LIST_ROWS = 10;
const BOARD_FILTER_TITLE = "$:/plugins/tiddly-board/ViewTemplateBodyFilter";

interface HomeGridInstance extends WidgetInstance {
  isDashboard: true;
  childWidgets: ChildWidget[];
  /** Filters of the lists that show all their notes. */
  openLists: Set<string>;
  headerRoot?: Root;
  /** Drawing the tiles again would end a drag or a rename, so a change waits until it is over. */
  hold?: { changed: boolean };
  tiles: TileUpdate[];
  destroyed?: boolean;
  /** A redraw that waits for the pointer. */
  waiting?: Promise<void>;
  update(changedTiddlers: Record<string, boolean>): void;
  /** What the tiles are made of, as a string, now and when they were drawn. */
  layout?: { read: () => string; drawn: string; hasBoard: boolean };
  onDestroy?(): void;
}

/** Resolves when the mouse button or finger that is down is released. */
let release: Promise<void> | undefined;

const watchPointer = () => {
  let end: (() => void) | undefined;
  // A timer, so that the click which follows the release reaches the element that was pressed.
  const released = () => setTimeout(() => end?.());
  const down = (event: PointerEvent) => {
    if (event.button !== 0) return;
    release ??= new Promise((resolve) => {
      end = () => {
        release = undefined;
        resolve();
      };
    });
  };
  document.addEventListener("pointerdown", down, true);
  for (const type of ["pointerup", "pointercancel", "contextmenu"]) document.addEventListener(type, released, true);
  window.addEventListener("blur", released);
};

function HomeGridWidget(this: HomeGridInstance, parseTreeNode: unknown, options: unknown) {
  this.childWidgets = [];
  this.openLists = new Set();
  this.tiles = [];
  this.initialise(parseTreeNode, options);
}
HomeGridWidget.prototype = new Widget(undefined, undefined);
HomeGridWidget.prototype.isDashboard = true;

HomeGridWidget.prototype.onDestroy = function (this: HomeGridInstance) {
  this.destroyed = true;
  this.headerRoot?.unmount();
  openPages -= 1;
  // A save destroys the widget and draws it again at once. Leaving the page only destroys it.
  setTimeout(() => {
    if (openPages === 0) session = undefined;
  });
  for (const child of this.childWidgets) child.destroy?.();
  this.childWidgets = [];
};

HomeGridWidget.prototype.render = function (this: HomeGridInstance, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "home-grid-page";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  openPages += 1;
  const body = document.createElement("div");
  container.append(body);
  this.renderGrid(body);
};

HomeGridWidget.prototype.execute = function () {};

HomeGridWidget.prototype.refresh = function (this: HomeGridInstance, changedTiddlers: Record<string, boolean>) {
  const significant = Object.keys(changedTiddlers).some(
    (title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/popup/"),
  );
  if (significant && this.hold) this.hold.changed = true;
  else if (significant) this.update(changedTiddlers);
  return false;
};

/**
 * Changes only what the change can have altered, and draws the whole grid when the tiles themselves differ.
 *
 * A redraw would mount a note tile's content again, and lose what the user types next or how far a board
 * is scrolled. While focus is in a note tile, each tile updates itself instead, and the next change after
 * focus leaves draws what differs. A grid with a board does the same while its tiles stay as they are.
 */
HomeGridWidget.prototype.update = function (this: HomeGridInstance, changedTiddlers: Record<string, boolean>) {
  const active = document.activeElement;
  const typing = active?.closest("[data-note-tile]") && this.domNodes[0]?.contains(active);
  const { layout } = this;
  // A change to the page itself can add, move or remove tiles.
  const isPageChanged = changedTiddlers[this.getVariable("currentTiddler") ?? ""];
  if (!layout || isPageChanged || (!typing && layout.read() !== layout.drawn)) return this.redraw();
  // Title links are left out: nothing changes in them, and they cannot draw themselves again here.
  if (typing || layout.hasBoard) for (const tile of this.tiles) tile.refresh(changedTiddlers);
  else if (release) this.redraw();
  else for (const tile of this.tiles) tile.redraw(changedTiddlers);
};

/** Replaces the tiles. Not while the pointer is down, because the click would be lost. */
HomeGridWidget.prototype.redraw = function (this: HomeGridInstance) {
  if (release) {
    this.waiting ??= release.then(() => {
      this.waiting = undefined;
      if (!this.destroyed) this.redraw();
    });
    return;
  }
  const body = this.domNodes[0]?.lastElementChild as HTMLElement | undefined;
  if (!body) return;
  keepFocus(body, () => {
    for (const child of this.childWidgets) child.destroy?.();
    this.childWidgets = [];
    this.tiles = [];
    body.replaceChildren();
    this.renderGrid(body);
  });
};

interface HomeWidgetDescriptor {
  title: string;
  caption: string;
  priority: number;
  hidden: boolean;
}

/**
 * The page a tile's title links to, or "" when it has none or the page is not in this wiki.
 * Hiding a tile saves a full copy of it, so a copy older than the field needs the shadow's value.
 */
function tilePage(wiki: Wiki, title: string, fields: Record<string, unknown>): string {
  const source = wiki.getShadowSource(title);
  const shadow = source ? wiki.getSubTiddler(source, title)?.fields : undefined;
  const page = String(fields[TILE_PAGE_FIELD] ?? shadow?.[TILE_PAGE_FIELD] ?? "");
  return page && (wiki.tiddlerExists(page) || wiki.isShadowTiddler(page)) ? page : "";
}

function listHomeWidgets(wiki: Wiki): HomeWidgetDescriptor[] {
  const titles = wiki.filterTiddlers(`[all[shadows+tiddlers]tag[${HOME_WIDGET_TAG}]!has[draft.of]]`);
  return titles
    .map((title) => {
      const fields = wiki.getTiddler(title)?.fields ?? {};
      const tags = parseTwList(fields.tags);
      const priorityRaw = Number(fields[HOME_WIDGET_PRIORITY_FIELD]);
      return {
        title,
        caption: typeof fields.caption === "string" && fields.caption ? fields.caption : title,
        priority: Number.isFinite(priorityRaw) ? priorityRaw : 999,
        hidden: tags.includes(HOME_WIDGET_HIDDEN_TAG),
      };
    })
    .sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));
}

function toggleWidgetHidden(wiki: Wiki, widgetTitle: string, hide: boolean): void {
  const tiddler = wiki.getTiddler(widgetTitle);
  const fields: Record<string, unknown> = tiddler ? { ...tiddler.fields } : { title: widgetTitle };
  const currentTags = parseTwList(fields.tags);
  const nextTags = hide
    ? [...new Set([...currentTags, HOME_WIDGET_HIDDEN_TAG])]
    : currentTags.filter((tag) => tag !== HOME_WIDGET_HIDDEN_TAG);
  fields.tags = stringifyTwList(nextTags);
  wiki.addTiddler(new $tw.Tiddler(fields));
}

HomeGridWidget.prototype.renderTitle = function (
  this: HomeGridInstance,
  card: HTMLElement,
  caption: string,
  page: string,
  isOwnName: boolean,
) {
  if (!caption) return;
  const heading = document.createElement("h2");
  heading.className = page || !isOwnName ? "tiddly-tile-title" : "tiddly-tile-title tiddly-tile-title-plain";
  card.appendChild(heading);
  if (!page) {
    heading.textContent = caption;
    return;
  }
  const link = this.makeChildWidget({
    type: "link",
    attributes: { to: { type: "string", value: page }, draggable: { type: "string", value: "no" } },
    children: [{ type: "text", text: caption }],
  });
  this.childWidgets.push(link);
  link.render(heading, null);
  heading.querySelector("a")?.append(lucideSvg(chevronRightIcon));
};

const openAlone = (title: string) =>
  window.dispatchEvent(new CustomEvent("tiddly-shell:navigate-open-solo", { detail: { title } }));

/** What to do with a dashboard's name when the dashboard appears. */
let arriving: { page: string; name: "edit" | "focus" } | undefined;

/**
 * The dashboard being edited. It is not in the widget, because TiddlyWiki replaces the widget each time
 * the dashboard is saved. `focus` is the control to focus then: a tile's position and its `data-tool`.
 */
interface EditSession {
  page: string;
  status: string;
  /** The tiles removed since editing began, the last one last. `run` puts one back among the tiles there are now. */
  removed?: Array<{ index: number; name: string; show?: string; run: (tiles: Tile[], page: string) => void }>;
  focus?: [index: number, tool: string];
}
let session: EditSession | undefined;
let openPages = 0;

HomeGridWidget.prototype.renderHeader = function (
  this: HomeGridInstance,
  page: string,
  isHome: boolean,
  tiles: Tile[],
  widgets: HomeWidgetDescriptor[],
  cards: TileCard[],
  emptySlot?: HTMLElement,
) {
  const wiki = this.wiki;
  const editing = session?.page === page ? session : undefined;
  const removed = () => (session?.page === page && session.removed) || [];
  // The tiles can come from another note, or from a second list on the page. A change would not reach those.
  const canEdit = findDashboard(wiki.parseTiddler(page).tree)?.start === this.parseTreeNode.start;
  // Read again for each change, because a rename can be saved just before the click that ended it.
  const tilesNow = (): Tile[] => {
    const listed = readTiles(findDashboard(wiki.parseTiddler(page).tree)?.children, wiki.getTiddlerText(page, ""));
    return isHome ? homeTiles(listed, widgets) : listed;
  };
  const save = (next: Tile[], status: string, focus?: EditSession["focus"]) => {
    session = { page, status, focus, removed: removed() };
    saveTiles(wiki, page, next);
  };
  const move = (from: number, to: number, name: string) => {
    if (to < 0 || to >= tiles.length) return;
    save(moveItem(tilesNow(), from, to), `${name}: position ${to + 1} of ${tiles.length}`, [to, "move"]);
  };
  const remove = (index: number, name: string) => {
    const { show } = tiles[index];
    const status = `${name} removed`;
    const focus: EditSession["focus"] = [Math.min(index, tiles.length - 2), "remove"];
    const isCard = isHome && widgets.some((widget) => widget.title === show);
    const run = isCard ? () => toggleWidgetHidden(wiki, show, false) : removeTile(wiki, page, tilesNow(), index);
    session = { page, status, focus, removed: [...removed(), { index, name, show, run }] };
    if (isCard) toggleWidgetHidden(wiki, show, true);
  };
  const add = (tile: Tile, name: string) => {
    const status = `${name} added`;
    // A card that is added again has nothing left to put back.
    if (session && tile.show) session.removed = removed().filter(({ show }) => show !== tile.show);
    if (isHome && widgets.some((widget) => widget.title === tile.show)) {
      // Home shows it again in its old place.
      session = { page, status, removed: removed() };
      toggleWidgetHidden(wiki, tile.show, false);
    } else save([...tilesNow(), tile], status, [tiles.length, "move"]);
  };
  const change = (
    index: number,
    changes: { size?: string; height?: string; title?: string },
    status: string,
    focus?: [number, string],
  ) =>
    save(
      tilesNow().map((tile, at) =>
        at === index
          ? Object.entries(changes).reduce(
              (next, [name, value]) => changeTile(next, name as keyof typeof changes, value),
              tile,
            )
          : tile,
      ),
      status,
      focus,
    );
  const rename = (index: number, typed: string | null, next?: Element | null) => {
    const { name, heading, ownName } = cards[index];
    const isChanged = this.hold?.changed;
    this.hold = undefined;
    const at = next ? cards.findIndex(({ slot }) => slot.contains(next)) : index;
    const tool = next ? (next as HTMLElement).dataset.tool : "rename";
    const focus: EditSession["focus"] = next !== null && at >= 0 && tool ? [at, tool] : undefined;
    const value = typed?.trim() ?? heading;
    if (value !== heading) {
      const title = value === ownName ? "" : value;
      change(index, { title }, `${name} renamed to ${value || ownName || "no name"}`, focus);
    } else if (next === undefined || isChanged) {
      if (editing) editing.focus = focus;
      this.redraw();
    }
  };
  // Saving draws the tiles again. Without a save, a change that came meanwhile does.
  const holdUntil = <T>(run: (end: (result?: T) => void) => void, save: (result: T) => void) => {
    const hold = { changed: false };
    this.hold = hold;
    run((result) => {
      this.hold = undefined;
      if (result !== undefined) save(result);
      else if (hold.changed) this.redraw();
    });
  };
  const tools = cards.map(({ card, slot, name, heading, ownName }, index) => ({
    slot,
    name,
    heading,
    ownName,
    startRename: () => (this.hold = { changed: false }),
    rename: (typed: string | null, next?: Element | null) => rename(index, typed, next),
    size: tiles[index].size ?? "",
    grid: card.parentElement as HTMLElement,
    move: (by: number) => move(index, index + by, name),
    drag: (handle: HTMLElement, event: PointerEvent) =>
      holdUntil<number>(
        (end) => dragTile(card, handle, event, end),
        (to) => move(index, to, name),
      ),
    dragCorner: (corner: HTMLElement, event: PointerEvent, sizes: string[]) =>
      holdUntil<TileShape>(
        (end) => dragCorner(card, corner, event, { before: shapeOf(tiles[index]), sizes }, end),
        ({ size, height }) => change(index, { size, height }, `${name}: size changed`),
      ),
    resize: (shape: Partial<TileShape>, tool: string) => change(index, shape, `${name}: size changed`, [index, tool]),
    height: () => card.offsetHeight,
    hasHeight: Boolean(shapeOf(tiles[index]).height),
    remove: () => remove(index, name),
  }));
  // While editing, each tile has its own remove control.
  if (!editing && canEdit && isDashboard(wiki, page)) {
    cards.forEach(({ gone, name }, index) => {
      gone?.append(tileGroup("tiddly-tile-actions", [tileButton("Remove tile", () => remove(index, name))]));
    });
  }
  if (!this.headerRoot) {
    const header = document.createElement("div");
    header.className = "home-grid-header";
    this.domNodes[0].prepend(header);
    this.headerRoot = createRoot(header);
  }
  const nameOnOpen = arriving?.page === page ? arriving.name : undefined;
  if (nameOnOpen) arriving = undefined;
  const moveToTrash = () => {
    this.invokeActionString("<$action-movetotrash $tiddler=<<dashboard>>/>", this, null, { dashboard: page });
    openAlone(HOME_VIEW_TITLE);
  };
  const header = React.createElement(DashboardHeader, {
    title: isHome ? HOME_TITLE : page,
    isHome,
    hasMenu: isDashboard(wiki, page),
    canEdit,
    isStart: isStartPage(wiki, page),
    nameOnOpen,
    rename: (name, keepFocus) => {
      const next = name.trim();
      // Another device or a menu can have removed it while the name was being typed.
      if (!wiki.tiddlerExists(page) || next === page) return null;
      const problem = renameDashboard(wiki, page, name);
      if (problem) return problem;
      // Canvas cards and links, and the Trash, do not follow through the relinkers.
      followRename(page, next);
      if (keepFocus) arriving = { page: next, name: "focus" };
      if (session?.page === page) session.page = next;
      // The click that ended the typing can have opened something else.
      if (wiki.getTiddlerList("$:/StoryList").includes(page)) openAlone(next);
      // The controls on screen act on the new name until the dashboard is drawn again.
      page = next;
      return null;
    },
    duplicate: () => openForNaming(duplicateDashboard(wiki, page, tiles)),
    openAtStart: () => setStartPage(wiki, page),
    moveToTrash: wiki.isShadowTiddler(TRASH_VIEW_TITLE) ? moveToTrash : undefined,
    reset: () => {
      if (session?.page === page) session.removed = [];
      resetHome(wiki);
    },
    addTile: {
      cards: widgets.filter(({ title }) => title !== page && !tiles.some((tile) => tile.show === title)),
      choices: () => tileChoices(wiki),
      add,
    },
    emptySlot,
    editing: Boolean(editing),
    setEditing: (on) => {
      session = on ? { page, status: "" } : undefined;
      this.redraw();
    },
    undo: editing?.removed?.length
      ? {
          name: editing.removed.at(-1).name,
          run: () => {
            const { index, run } = editing.removed.at(-1);
            const focus: EditSession["focus"] = [Math.min(index, tiles.length), "move"];
            session = { page, status: "Tile put back", focus, removed: editing.removed.slice(0, -1) };
            run(tiles, page);
          },
        }
      : undefined,
    status: editing?.status ?? "",
    tools: editing ? tools : [],
  });
  flushSync(() => this.headerRoot?.render(header));
  if (!editing?.focus) return;
  const [index, tool] = editing.focus;
  editing.focus = undefined;
  const control = cards[index]?.slot.querySelector<HTMLElement>(`[data-tool="${tool}"]`);
  // Without tiles, the button to continue with is in the header.
  const next = control ?? this.domNodes[0].querySelector<HTMLElement>('[data-tool="no-tiles"]');
  next?.focus({ preventScroll: tool !== "move" });
};

const openForNaming = (title: string) => {
  arriving = { page: title, name: "edit" };
  openAlone(title);
};

/** The template that draws the note as a board when it is opened. None for other notes, or with Boards off. */
const boardTemplate = (widget: HomeGridInstance, title: string): string | undefined =>
  widget.wiki.filterTiddlers(
    widget.wiki.getTiddlerText(BOARD_FILTER_TITLE, ""),
    widget.makeFakeWidgetWithVariables({ currentTiddler: title }),
  )[0];

HomeGridWidget.prototype.renderTransclusion = function (this: HomeGridInstance, body: HTMLElement, title: string) {
  // Without these, the note reads and writes the dashboard's fields, as its outline does.
  const child = this.wiki.makeTranscludeWidget(boardTemplate(this, title) ?? title, {
    parentWidget: this,
    document,
    importPageMacros: true,
    variables: { currentTiddler: title, storyTiddler: title },
  });
  this.childWidgets.push(child);
  child.render(body, null);
  return child;
};

/** A tile with any content: it is mounted again, because it may not follow every change by itself. */
HomeGridWidget.prototype.renderContent = function (
  this: HomeGridInstance,
  body: HTMLElement,
  title: string,
): TileUpdate {
  let child = this.renderTransclusion(body, title);
  const refresh = (changedTiddlers: Record<string, boolean>) => child.refresh(changedTiddlers);
  const remount = () =>
    keepFocus(body, () => {
      child.destroy?.();
      this.childWidgets = this.childWidgets.filter((other) => other !== child);
      body.replaceChildren();
      child = this.renderTransclusion(body, title);
    });
  // The Notes card follows each change itself, and costs the most to mount again.
  const isNotesCard = () =>
    title === NOTES_CARD_TITLE && this.wiki.getTiddlerText(title, "").trim() === "<$tiddly-notes-home-widget/>";
  return { refresh, redraw: (changed) => (isNotesCard() ? refresh(changed) : remount()) };
};

/** A tile whose content follows from `read`: it is drawn again only when that differs. */
const drawWhenDifferent = <T>(body: HTMLElement, read: () => T, draw: (value: T) => void): TileUpdate => {
  let drawn: string | undefined;
  const update = () => {
    const value = read();
    const next = JSON.stringify(value);
    if (next === drawn) return;
    drawn = next;
    keepFocus(body, () => {
      body.replaceChildren();
      draw(value);
    });
  };
  update();
  return { refresh: update, redraw: update };
};

/** The notes that a list shows, or why it shows none. */
HomeGridWidget.prototype.readNoteRows = function (this: HomeGridInstance, filter: string): NoteRows {
  const wiki = this.wiki;
  try {
    wiki.parseFilter(filter);
  } catch {
    return "This list's filter has a mistake in it.";
  }
  // A filter can still name a deleted note, as `[[Title]]` does.
  const { items } = parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, ""));
  const titles = wiki.filterTiddlers(filter, this).filter((title) => wiki.tiddlerExists(title) || !items[title]);
  if (titles.length === 0) return "No notes match yet.";
  return titles.map((title) => {
    const caption = wiki.getTiddler(title)?.fields.caption;
    return [title, typeof caption === "string" && caption ? caption : title];
  });
};

/** Buttons that open notes: MAX_LIST_ROWS of them, and a button for the rest. */
HomeGridWidget.prototype.renderNoteRows = function (
  this: HomeGridInstance,
  body: HTMLElement,
  filter: string,
  notes: NoteRows,
) {
  if (typeof notes === "string") {
    body.appendChild(tileText(notes));
    return;
  }
  const rows = notes.map(([title, label]) => {
    const open = () => this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    return tileButton(label, open, "tiddly-tile-row");
  });
  const isLong = rows.length > MAX_LIST_ROWS && !this.openLists.has(filter);
  const rest = isLong ? rows.splice(MAX_LIST_ROWS) : [];
  const list = tileGroup("tiddly-tile-list", rows);
  body.appendChild(list);
  if (rest.length === 0) return;
  const showRest = () => {
    this.openLists.add(filter);
    more.replaceWith(...rest);
    rest[0].focus();
  };
  const more = tileButton(`Show ${rest.length} more`, showRest, "tiddly-tile-row");
  list.append(more);
};

HomeGridWidget.prototype.renderLinks = function (
  this: HomeGridInstance,
  body: HTMLElement,
  links: Array<TileLink & { isMissing?: boolean }>,
) {
  const rows = links.map((link) => {
    if ("title" in link) {
      const open = () => this.dispatchEvent({ type: "tm-navigate", navigateTo: link.title });
      const row = tileButton(link.label, open, "tiddly-tile-row");
      if (link.isMissing) {
        row.classList.add("tiddly-tile-missing");
        row.title = "No note with this name yet";
      }
      return row;
    }
    const anchor = document.createElement("a");
    anchor.className = "tiddly-tile-row";
    anchor.href = link.href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = link.label;
    anchor.title = link.label;
    return anchor;
  });
  body.appendChild(rows.length > 0 ? tileGroup("tiddly-tile-list", rows) : tileText("No links yet."));
};

/** A title and its label for each row, or a line that says why there are none. */
type NoteRows = string | Array<[title: string, label: string]>;

interface TileUpdate {
  /** Updates the content without mounting it again. */
  refresh(changedTiddlers: Record<string, boolean>): void;
  redraw(changedTiddlers: Record<string, boolean>): void;
}

interface TileCard {
  card: HTMLElement;
  /** Holds the tile's controls while the dashboard is being edited. */
  slot: HTMLElement;
  name: string;
  heading: string;
  ownName: string;
  /** The tile's content, when its note is gone. */
  gone?: HTMLElement;
}

const isTrashed = (wiki: Wiki, title: string): boolean =>
  Object.hasOwn(parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, "")).items, title);

const shapeOf = ({ size = "", height = "" }: Tile): TileShape => ({ size, height });

HomeGridWidget.prototype.renderTile = function (this: HomeGridInstance, grid: HTMLElement, tile: Tile): TileCard {
  const wiki = this.wiki;
  const card = document.createElement("div");
  card.className = "home-widget-card";
  showShape(card, shapeOf(tile));
  grid.appendChild(card);
  const body = document.createElement("div");
  body.className = "home-widget-body";

  const source = tile.show ?? tile.note;
  const fields = source ? wiki.getTiddler(source)?.fields : undefined;
  const ownCaption = tile.note ?? (typeof fields?.caption === "string" ? fields.caption : "");
  const caption = tile.title ?? ownCaption;
  const page = tile.note ? (fields ? tile.note : "") : fields ? tilePage(wiki, tile.show, fields) : "";
  const slot = document.createElement("div");
  slot.className = "home-tile-tools";
  card.appendChild(slot);
  const heading = caption || (page && source) || "";
  this.renderTitle(card, heading, page, !tile.title);
  card.appendChild(body);

  let gone: HTMLElement | undefined;
  // Marks the content that `update` must not mount again while the user types in it.
  if (tile.note) body.dataset.noteTile = "";
  const { list, links } = tile;
  if (list) {
    const read = () => this.readNoteRows(list);
    this.tiles.push(drawWhenDifferent(body, read, (notes) => this.renderNoteRows(body, list, notes)));
  } else if (links) {
    const read = () =>
      parseLinks(links).map((link) => ({ ...link, isMissing: "title" in link && !wiki.getTiddler(link.title) }));
    this.tiles.push(drawWhenDifferent(body, read, (rows) => this.renderLinks(body, rows)));
  } else if (fields) this.tiles.push(this.renderContent(body, source));
  else if (tile.note) {
    body.appendChild(tileText(isTrashed(wiki, tile.note) ? "This note is in Trash." : "This note does not exist."));
    gone = body;
  } else body.appendChild(tileText("This tile is not available. Its plugin may be turned off."));
  const ownName = ownCaption || (page && source) || "";
  return { card, slot, name: caption || source || "Tile", heading, ownName, gone };
};

HomeGridWidget.prototype.renderGrid = function (this: HomeGridInstance, container: HTMLElement) {
  const wiki = this.wiki;
  this.layout = undefined;
  for (let ancestor = this.parentWidget; ancestor; ancestor = ancestor.parentWidget) {
    if (!ancestor.isDashboard) continue;
    container.appendChild(tileText("A dashboard cannot show another dashboard."));
    return;
  }
  const page = this.getVariable("currentTiddler") ?? "";
  const listed = readTiles(this.parseTreeNode.children, wiki.getTiddlerText(page, ""));
  const isPage = isDashboard(wiki, page);
  // An empty widget in an ordinary note has always shown Home's tiles.
  const isHome = page === HOME_VIEW_TITLE || (!isPage && listed.length === 0);
  const widgets = listHomeWidgets(wiki);
  const tiles = isHome ? homeTiles(listed, widgets) : listed;
  const body = document.createElement("div");
  body.className = "home-grid-body";
  container.appendChild(body);
  const cards = tiles.map((tile) => this.renderTile(body, tile));
  if (isPage && session?.page === page) {
    body.dataset.editing = "";
    for (const { card, slot } of cards) for (const part of card.children) part.inert = part !== slot;
  }
  const emptySlot = document.createElement("div");
  if (tiles.length === 0) {
    const hint = isHome
      ? "Home has no tiles. Add one to get started."
      : "Nothing here yet. Add a list of notes, one note, links, or a card from a plugin.";
    emptySlot.className = "home-empty";
    emptySlot.append(tileText(isPage ? hint : "Home has no tiles."));
    body.appendChild(emptySlot);
  }
  if (isPage || isHome) {
    this.renderHeader(page, isHome, tiles, widgets, cards, tiles.length === 0 && isPage ? emptySlot : undefined);
  }
  const sources = tiles.flatMap((tile) => (tile.list || tile.links ? [] : [tile.show ?? tile.note]));
  const read = () =>
    JSON.stringify([
      isDashboard(wiki, page),
      isStartPage(wiki, page),
      listHomeWidgets(wiki),
      sources.map((source) => {
        const fields = wiki.getTiddler(source)?.fields;
        if (!fields) return isTrashed(wiki, source ?? "");
        return [fields.caption, tilePage(wiki, source, fields), boardTemplate(this, source)];
      }),
    ]);
  this.layout = { read, drawn: read(), hasBoard: sources.some((source) => boardTemplate(this, source)) };
};

/** Opens the page chosen with "Open at start" when the wiki folder has loaded, unless a note was opened first. */
const openStartPage = (wiki: Wiki) => {
  const booted = wiki.getTiddlerList("$:/StoryList");
  const onChange = (changes: Record<string, unknown>) => {
    if (wiki.getTiddlerList("$:/StoryList").join("\n") !== booted.join("\n")) {
      wiki.removeEventListener("change", onChange);
      return;
    }
    if (!changes[START_TITLE]) return;
    const title = startPage(wiki, booted);
    if (title) openAlone(title);
  };
  wiki.addEventListener("change", onChange);
};

/** `<$action-new-dashboard/>` creates a dashboard and opens it with its name ready to edit. */
function NewDashboardWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
NewDashboardWidget.prototype = new Widget(undefined, undefined);
NewDashboardWidget.prototype.invokeAction = function (this: WidgetInstance) {
  openForNaming(createDashboard(this.wiki));
  return true;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["action-new-dashboard"] = NewDashboardWidget;
  exports["tiddly-notes-home-widget"] = NotesHomeWidget;
  exports["tiddly-dashboard"] = HomeGridWidget;
  // The name before the rename. Saved copies of the Home page and user pages still embed it.
  exports["tiddly-home-grid"] = HomeGridWidget;
  if ($tw.wiki) openStartPage($tw.wiki);
  watchPointer();
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo) {
        return event;
      }
      removeDashboardsFromStoryList($tw.wiki, "$:/StoryList");
      return event;
    });
  }
}

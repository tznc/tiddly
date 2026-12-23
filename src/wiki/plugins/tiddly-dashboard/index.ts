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

import { __iconNode as chevronRightIcon } from "lucide-react/dist/esm/icons/chevron-right.js";
import { __iconNode as pinOffIcon } from "lucide-react/dist/esm/icons/pin-off.js";
import { __iconNode as pinIcon } from "lucide-react/dist/esm/icons/pin.js";
import { __iconNode as settingsIcon } from "lucide-react/dist/esm/icons/settings.js";
import { lucideSvg } from "../lib/lucide-dom";
import { keepFocus, tileButton, tileGroup, tileText } from "../lib/tile-dom";
import { isProtectedTitle } from "../shared-utils";
import { parseTwList, stringifyTwList } from "../shared-tags";
import { TRASH_STORE_TITLE, parseStore } from "../tiddly-trash/trash-core";
import { homeTiles, parseLinks, readTiles, type Tile } from "./dashboard-core";
import {
  computeHomeSections,
  DASHBOARD_TAG,
  HOME_PINNED_FIELD,
  HOME_PINNED_VALUE,
  HOME_TITLE,
  HOME_VIEW_TITLE,
  HOME_WIDGET_HIDDEN_TAG,
  HOME_WIDGET_PRIORITY_FIELD,
  HOME_WIDGET_TAG,
  TILE_PAGE_FIELD,
  isHomePinned,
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
  destroy?(): void;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

function isDashboard(wiki: Wiki, title: string): boolean {
  return title === HOME_VIEW_TITLE || parseTwList(wiki.getTiddler(title)?.fields.tags).includes(DASHBOARD_TAG);
}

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

function trashedTitleSet(wiki: Wiki): Set<string> {
  const store = parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, ""));
  return new Set(Object.keys(store.items));
}

function excerpt(text: unknown): string {
  const value = typeof text === "string" ? text : "";
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3);
  return lines.join(" ").slice(0, 200);
}

// ─── Notes widget: recent + pinned notes, Google-Keep style ───────────────────

interface NotesHomeInstance extends WidgetInstance {}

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
  const significant = Object.keys(changedTiddlers).some((title) => !title.startsWith("$:/temp/"));
  if (significant) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (container) this.redraw(container);
  }
  return false;
};

NotesHomeWidget.prototype.redraw = function (this: NotesHomeInstance, container: HTMLElement) {
  keepFocus(container, () => {
    container.replaceChildren();
    this.renderNotes(container);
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

NotesHomeWidget.prototype.renderNotes = function (this: NotesHomeInstance, container: HTMLElement) {
  const wiki = this.wiki;
  const trashed = trashedTitleSet(wiki);
  const { pinned, recent } = computeHomeSections(listNoteCandidates(wiki), trashed);
  const mkCard = (title: string, isPinned: boolean): HTMLElement => {
    const tiddler = wiki.getTiddler(title);
    const fields = tiddler?.fields ?? {};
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
    pinBtn.append(lucideSvg(isPinned ? pinOffIcon : pinIcon, 14));
    pinBtn.onclick = () => {
      toggleNotePinned(wiki, title);
      this.redraw(container);
    };

    card.append(openBtn, tileText(excerpt(wiki.getTiddler(title)?.fields.text) || "(No text)"), pinBtn);
    return card;
  };

  const addSection = (label: string, titles: string[], isPinned: boolean) => {
    container.appendChild(tileText(label));
    const grid = document.createElement("div");
    grid.className = `home-note-grid home-note-grid-${isPinned ? "pinned" : "recent"}`;
    grid.append(...titles.map((title) => mkCard(title, isPinned)));
    container.appendChild(grid);
  };

  if (pinned.length > 0) addSection("Pinned", pinned, true);
  if (recent.length > 0) addSection("Recent", recent, false);
  if (pinned.length + recent.length === 0) container.appendChild(tileText("No notes yet."));
};

// ─── Dashboard: Home, or the tiles listed inside the widget ───────────────────

const MAX_LIST_ROWS = 10;

interface HomeGridInstance extends WidgetInstance {
  isDashboard: true;
  childWidgets: ChildWidget[];
  /** Filters of the lists that show all their notes. */
  openLists: Set<string>;
  outsideClickHandler?: (event: MouseEvent) => void;
  customizeOpen?: boolean;
  onDestroy?(): void;
}

function HomeGridWidget(this: HomeGridInstance, parseTreeNode: unknown, options: unknown) {
  this.childWidgets = [];
  this.openLists = new Set();
  this.initialise(parseTreeNode, options);
}
HomeGridWidget.prototype = new Widget(undefined, undefined);
HomeGridWidget.prototype.isDashboard = true;

HomeGridWidget.prototype.onDestroy = function (this: HomeGridInstance) {
  if (this.outsideClickHandler) {
    document.removeEventListener("click", this.outsideClickHandler);
    this.outsideClickHandler = undefined;
  }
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
  this.renderGrid(container);
};

HomeGridWidget.prototype.execute = function () {};

HomeGridWidget.prototype.refresh = function (this: HomeGridInstance, changedTiddlers: Record<string, boolean>) {
  const significant = Object.keys(changedTiddlers).some(
    (title) => !title.startsWith("$:/temp/") && !title.startsWith("$:/state/popup/"),
  );
  if (significant) {
    const container = this.domNodes[0] as HTMLElement | undefined;
    if (container) this.redraw(container);
  }
  return false;
};

HomeGridWidget.prototype.redraw = function (this: HomeGridInstance, container: HTMLElement) {
  keepFocus(container, () => {
    for (const child of this.childWidgets) child.destroy?.();
    this.childWidgets = [];
    container.replaceChildren();
    this.renderGrid(container);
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
) {
  if (!caption) return;
  const heading = document.createElement("h2");
  heading.className = page ? "tiddly-tile-title" : "tiddly-tile-title tiddly-tile-title-plain";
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
  heading.querySelector("a")?.append(lucideSvg(chevronRightIcon, 14));
};

HomeGridWidget.prototype.renderCustomize = function (
  this: HomeGridInstance,
  widgets: HomeWidgetDescriptor[],
  container: HTMLElement,
): HTMLElement {
  const wiki = this.wiki;
  const customizeWrap = document.createElement("div");
  customizeWrap.style.cssText = "position:relative;";
  const customizeBtn = document.createElement("button");
  customizeBtn.type = "button";
  customizeBtn.className = "tiddly-tile-action";
  customizeBtn.append(lucideSvg(settingsIcon, 14), "Customize");
  customizeWrap.appendChild(customizeBtn);

  const panel = document.createElement("div");
  panel.className = "home-customize-panel";
  panel.style.cssText =
    "position:absolute;right:0;top:calc(100% + 6px);z-index:20;min-width:220px;background:var(--popover);border:1px solid var(--border);border-radius:10px;box-shadow:var(--shadow-lg);padding:10px;";
  // The panel is rebuilt after each change and stays open until a click outside it.
  const showPanel = (open: boolean) => {
    this.customizeOpen = open;
    panel.style.display = open ? "block" : "none";
  };
  showPanel(Boolean(this.customizeOpen));
  panel.appendChild(tileText("Show on Home"));

  for (const widget of widgets) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;gap:8px;align-items:center;cursor:pointer;font-size:12.5px;padding:4px 0;";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !widget.hidden;
    input.dataset.focusKey = `show:${widget.title}`;
    input.onchange = () => {
      toggleWidgetHidden(wiki, widget.title, !input.checked);
      this.redraw(container);
    };
    const label = document.createElement("span");
    label.textContent = widget.caption;
    row.appendChild(input);
    row.appendChild(label);
    panel.appendChild(row);
  }

  customizeBtn.onclick = (event) => {
    event.stopPropagation();
    showPanel(!this.customizeOpen);
  };
  if (this.outsideClickHandler) document.removeEventListener("click", this.outsideClickHandler);
  this.outsideClickHandler = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (!target || customizeWrap.contains(target)) return;
    showPanel(false);
  };
  document.addEventListener("click", this.outsideClickHandler);

  customizeWrap.appendChild(panel);
  return customizeWrap;
};

HomeGridWidget.prototype.renderTransclusion = function (this: HomeGridInstance, body: HTMLElement, title: string) {
  const child = this.wiki.makeTranscludeWidget(title, { parentWidget: this, document, importPageMacros: true });
  this.childWidgets.push(child);
  child.render(body, null);
};

/** Buttons that open notes: MAX_LIST_ROWS of them, and a button for the rest. */
HomeGridWidget.prototype.renderNoteRows = function (this: HomeGridInstance, body: HTMLElement, filter: string) {
  const wiki = this.wiki;
  try {
    wiki.parseFilter(filter);
  } catch {
    body.appendChild(tileText("This list's filter has a mistake in it."));
    return;
  }
  const trashed = trashedTitleSet(wiki);
  const titles = wiki.filterTiddlers(filter, this).filter((title) => !trashed.has(title));
  if (titles.length === 0) {
    body.appendChild(tileText("No notes match yet."));
    return;
  }
  const rows = titles.map((title) => {
    const caption = wiki.getTiddler(title)?.fields.caption;
    const open = () => this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    return tileButton(typeof caption === "string" && caption ? caption : title, open, "tiddly-tile-row");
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

HomeGridWidget.prototype.renderLinks = function (this: HomeGridInstance, body: HTMLElement, value: string) {
  const rows = parseLinks(value).map((link) => {
    if ("title" in link) {
      const open = () => this.dispatchEvent({ type: "tm-navigate", navigateTo: link.title });
      return tileButton(link.label, open, "tiddly-tile-row");
    }
    const anchor = document.createElement("a");
    anchor.className = "tiddly-tile-row";
    anchor.href = link.href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = link.label;
    return anchor;
  });
  body.appendChild(rows.length > 0 ? tileGroup("tiddly-tile-list", rows) : tileText("No links yet."));
};

HomeGridWidget.prototype.renderTile = function (this: HomeGridInstance, grid: HTMLElement, tile: Tile) {
  const wiki = this.wiki;
  const card = document.createElement("div");
  card.className = "home-widget-card";
  if (tile.size) card.dataset.size = tile.size;
  grid.appendChild(card);
  const body = document.createElement("div");
  body.className = "home-widget-body";

  const source = tile.show ?? tile.note;
  const fields = source ? wiki.getTiddler(source)?.fields : undefined;
  const caption = tile.title ?? tile.note ?? (typeof fields?.caption === "string" ? fields.caption : "");
  const page = tile.note ? (fields ? tile.note : "") : fields ? tilePage(wiki, tile.show, fields) : "";
  this.renderTitle(card, caption || (page && source) || "", page);
  card.appendChild(body);

  if (tile.list) this.renderNoteRows(body, tile.list);
  else if (tile.links) this.renderLinks(body, tile.links);
  else if (fields) this.renderTransclusion(body, source);
  else if (tile.note) body.appendChild(tileText("This note does not exist."));
  else body.appendChild(tileText("This tile is not available. Its plugin may be turned off."));
};

HomeGridWidget.prototype.renderGrid = function (this: HomeGridInstance, container: HTMLElement) {
  const wiki = this.wiki;
  for (let ancestor = this.parentWidget; ancestor; ancestor = ancestor.parentWidget) {
    if (!ancestor.isDashboard) continue;
    container.appendChild(tileText("A dashboard cannot show another dashboard."));
    return;
  }
  const page = this.getVariable("currentTiddler") ?? "";
  const listed = readTiles(this.parseTreeNode.children);
  const isPage = isDashboard(wiki, page);
  // An empty widget in an ordinary note has always shown Home's tiles.
  const isHome = page === HOME_VIEW_TITLE || (!isPage && listed.length === 0);
  const widgets = isHome ? listHomeWidgets(wiki) : [];
  const tiles = isHome ? homeTiles(listed, widgets) : listed;

  if (isPage || isHome) {
    const header = document.createElement("div");
    header.className = "home-grid-header";
    const title = document.createElement("h1");
    title.textContent = isHome ? HOME_TITLE : page;
    header.appendChild(title);
    if (isHome) header.appendChild(this.renderCustomize(widgets, container));
    container.appendChild(header);
  }

  const body = document.createElement("div");
  body.className = "home-grid-body";
  container.appendChild(body);
  for (const tile of tiles) this.renderTile(body, tile);
  if (tiles.length > 0) return;
  body.appendChild(
    tileText(isHome ? "All Home widgets are hidden. Use Customize to show one." : "This dashboard has no tiles yet."),
  );
};

/**
 * Scrolls to the top when a note or page opens at the top of the river. TiddlyWiki scrolls the
 * window for this, but in the app the river has its own scroll area.
 */
const scrollToNewTopItem = (wiki: Wiki) => {
  let before = wiki.getTiddlerList("$:/StoryList");
  wiki.addEventListener("change", (changes: Record<string, unknown>) => {
    if (!changes["$:/StoryList"]) return;
    const story = wiki.getTiddlerList("$:/StoryList");
    if (story[0] && !before.includes(story[0])) {
      const river = document.querySelector("main");
      if (river) river.scrollTop = 0;
    }
    before = story;
  });
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-notes-home-widget"] = NotesHomeWidget;
  exports["tiddly-dashboard"] = HomeGridWidget;
  // The name before the rename. Saved copies of the Home page and user pages still embed it.
  exports["tiddly-home-grid"] = HomeGridWidget;
  if ($tw.wiki) scrollToNewTopItem($tw.wiki);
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

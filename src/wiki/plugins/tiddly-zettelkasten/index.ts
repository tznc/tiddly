/**
 * Zettelkasten action + manager widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-app-zettelkasten/zettelkasten.js` (module-type: widget).
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  utils: {
    stringifyDate(value: Date): string;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: Wiki;
};

import {
  DEFAULT_ZETTEL_TYPE,
  generateZettelId,
  groupZettelsByType,
  listZettelTitles,
  nextZettelType,
  normalizeZettelType,
  pickRandomZettelTitle,
  uniqueZettelTitle,
  withZettelTag,
  ZETTEL_ID_FIELD,
  ZETTEL_TAG,
  ZETTEL_TYPE_FIELD,
  ZETTELKASTEN_VIEW_TITLE,
  type ZettelType,
} from "./zettel-core";
import { tileButton, tileGroup, tileText } from "../lib/tile-dom";
import { NAME_NOTE_TITLE } from "../shared-utils";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  addTiddler(tiddler: unknown): void;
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

function existingZettelIds(wiki: Wiki): Set<string> {
  return new Set(
    wiki
      .filterTiddlers(`[has[${ZETTEL_ID_FIELD}]]`)
      .map((title) => String(wiki.getTiddler(title)?.fields?.[ZETTEL_ID_FIELD] ?? ""))
      .filter(Boolean),
  );
}

// ─── action-newzettel: capture a new fleeting/literature/permanent note ───────

interface NewZettelAttrs {
  zettelType?: string;
  storyTitle: string;
}

function NewZettelWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
NewZettelWidget.prototype = new Widget(undefined, undefined);

NewZettelWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

NewZettelWidget.prototype.execute = function (this: WidgetInstance & NewZettelAttrs) {
  this.zettelType = this.getAttribute("$type", DEFAULT_ZETTEL_TYPE);
  this.storyTitle = this.getAttribute("story", "$:/StoryList") ?? "$:/StoryList";
};

NewZettelWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$type || changedAttributes.story) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

NewZettelWidget.prototype.invokeAction = function (this: WidgetInstance & NewZettelAttrs) {
  const wiki = this.wiki;
  const zettelType: ZettelType = normalizeZettelType(this.zettelType) ?? DEFAULT_ZETTEL_TYPE;
  const existingTitles = new Set(wiki.filterTiddlers("[all[tiddlers]]"));
  const id = generateZettelId(new Date(), existingZettelIds(wiki));
  const title = uniqueZettelTitle("Untitled", existingTitles);
  const nowStamp = $tw.utils.stringifyDate(new Date());
  wiki.addTiddler(
    new $tw.Tiddler({
      title,
      tags: ZETTEL_TAG,
      [ZETTEL_TYPE_FIELD]: zettelType,
      [ZETTEL_ID_FIELD]: id,
      created: nowStamp,
      modified: nowStamp,
      text: "",
    }),
  );
  new $tw.Story({ wiki, storyTitle: this.storyTitle }).navigateTiddler(title);
  this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
  wiki.addTiddler(new $tw.Tiddler({ title: NAME_NOTE_TITLE, text: title }));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

// ─── action-addtozettelkasten: fold an ordinary note into the slip-box ────────

interface TiddlerAttrs {
  actionTiddler?: string;
}

function AddToZettelkastenWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
AddToZettelkastenWidget.prototype = new Widget(undefined, undefined);

AddToZettelkastenWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

AddToZettelkastenWidget.prototype.execute = function (this: WidgetInstance & TiddlerAttrs) {
  this.actionTiddler = this.getAttribute("$tiddler");
};

AddToZettelkastenWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$tiddler) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

AddToZettelkastenWidget.prototype.invokeAction = function (this: WidgetInstance & TiddlerAttrs) {
  const wiki = this.wiki;
  const title = this.actionTiddler;
  if (!title) return true;
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return true;
  const fields: Record<string, unknown> = { ...tiddler.fields };
  if (!fields[ZETTEL_ID_FIELD]) {
    fields[ZETTEL_ID_FIELD] = generateZettelId(new Date(), existingZettelIds(wiki));
  }
  if (!normalizeZettelType(fields[ZETTEL_TYPE_FIELD])) {
    fields[ZETTEL_TYPE_FIELD] = DEFAULT_ZETTEL_TYPE;
  }
  fields.tags = withZettelTag(fields.tags);
  wiki.addTiddler(new $tw.Tiddler(fields));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

// ─── action-cyclezetteltype: fleeting -> literature -> permanent -> fleeting ──

function CycleZettelTypeWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
CycleZettelTypeWidget.prototype = new Widget(undefined, undefined);

CycleZettelTypeWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

CycleZettelTypeWidget.prototype.execute = function (this: WidgetInstance & TiddlerAttrs) {
  this.actionTiddler = this.getAttribute("$tiddler");
};

CycleZettelTypeWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$tiddler) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

CycleZettelTypeWidget.prototype.invokeAction = function (this: WidgetInstance & TiddlerAttrs) {
  const wiki = this.wiki;
  const title = this.actionTiddler;
  if (!title) return true;
  const tiddler = wiki.getTiddler(title);
  if (!tiddler) return true;
  const fields: Record<string, unknown> = { ...tiddler.fields };
  fields[ZETTEL_TYPE_FIELD] = nextZettelType(fields[ZETTEL_TYPE_FIELD]);
  wiki.addTiddler(new $tw.Tiddler(fields));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
};

// ─── action-randomzettel: serendipitous note discovery ────────────────────────

interface RandomZettelAttrs extends TiddlerAttrs {
  storyTitle: string;
}

function RandomZettelWidget(this: WidgetInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
RandomZettelWidget.prototype = new Widget(undefined, undefined);

RandomZettelWidget.prototype.render = function (this: WidgetInstance, parent, _nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
};

RandomZettelWidget.prototype.execute = function (this: WidgetInstance & RandomZettelAttrs) {
  this.actionTiddler = this.getAttribute("$tiddler");
  this.storyTitle = this.getAttribute("story", "$:/StoryList") ?? "$:/StoryList";
};

RandomZettelWidget.prototype.refresh = function (this: WidgetInstance, changedTiddlers: Record<string, boolean>) {
  const changedAttributes = this.computeAttributes();
  if (changedAttributes.$tiddler || changedAttributes.story) {
    this.refreshSelf();
    return true;
  }
  return this.refreshChildren(changedTiddlers);
};

RandomZettelWidget.prototype.invokeAction = function (this: WidgetInstance & RandomZettelAttrs) {
  const wiki = this.wiki;
  const titles = listZettelTitles(wiki);
  const target = pickRandomZettelTitle(titles, this.actionTiddler);
  if (!target) return true;
  new $tw.Story({ wiki, storyTitle: this.storyTitle }).navigateTiddler(target);
  this.dispatchEvent({ type: "tm-navigate", navigateTo: target });
  return true;
};

// ─── Zettelkasten manager: grouped list + quick capture (ZettelkastenView) ────

/** How many rows are drawn at first, and how many more each Show more adds. */
const PAGE_SIZE = 100;

/** How many rows of each tab Show more has reached, and the last one drawn. Outlives the widget. */
const reached: Record<string, { limit: number; last: string }> = {};

interface ZettelkastenManager extends WidgetInstance {
  zettelTab: "all" | ZettelType | "untyped";
  /** Everything the drawn page shows. A redraw that would show the same is left out. */
  drawn?: string;
  rerender(container: HTMLElement): void;
  renderList(container: HTMLElement): void;
}

const TAB_LABELS: Record<ZettelkastenManager["zettelTab"], string> = {
  all: "All",
  fleeting: "Fleeting",
  literature: "Literature",
  permanent: "Permanent",
  untyped: "Untyped",
};

function ZettelkastenManagerWidget(this: ZettelkastenManager, parseTreeNode: unknown, options: unknown) {
  this.zettelTab = "all";
  this.initialise(parseTreeNode, options);
}
ZettelkastenManagerWidget.prototype = new Widget(undefined, undefined);

ZettelkastenManagerWidget.prototype.render = function (this: ZettelkastenManager, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "tiddly-zettelkasten-manager";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.drawn = undefined;
  this.renderList(container);
};

ZettelkastenManagerWidget.prototype.execute = function () {};

ZettelkastenManagerWidget.prototype.refresh = function (
  this: ZettelkastenManager,
  changedTiddlers: Record<string, boolean>,
) {
  // A draft is no zettel yet, and typing changes it at each key.
  const concerns = Object.keys(changedTiddlers).some(
    (title) => !title.startsWith("$:/temp/") && !this.wiki.getTiddler(title)?.fields["draft.of"],
  );
  const container = this.domNodes[0] as HTMLElement | undefined;
  if (concerns && container) this.rerender(container);
  return false;
};

/** Redraws, and gives the focus back to the same control or row. */
ZettelkastenManagerWidget.prototype.rerender = function (this: ZettelkastenManager, container: HTMLElement) {
  const rows = () => Array.from(container.querySelectorAll<HTMLElement>("[data-zettel-title]"));
  const active = document.activeElement as HTMLElement | null;
  const focused = active && container.contains(active) ? active : null;
  const index = focused ? rows().indexOf(focused) : -1;
  this.renderList(container);
  if (!focused || focused.isConnected) return;
  const { zettelTitle, zettelKey } = focused.dataset;
  const drawn = rows();
  // A row that is gone leaves the focus to the row now in its place.
  const target =
    index < 0
      ? container.querySelector<HTMLElement>(`[data-zettel-key="${zettelKey}"]`)
      : (drawn.find((row) => row.dataset.zettelTitle === zettelTitle) ?? drawn[Math.min(index, drawn.length - 1)]);
  (target ?? container.querySelector<HTMLElement>('[aria-selected="true"]'))?.focus({ preventScroll: true });
};

ZettelkastenManagerWidget.prototype.renderList = function (this: ZettelkastenManager, container: HTMLElement) {
  const wiki = this.wiki;
  const allTitles = listZettelTitles(wiki);
  const groups = groupZettelsByType(allTitles, (title) => wiki.getTiddler(title)?.fields);
  const tab = this.zettelTab ?? "all";
  const titles = tab === "all" ? allTitles : groups[tab];
  const self = this;

  const place = (reached[tab] ??= { limit: PAGE_SIZE, last: "" });
  // A change can push the last row past the limit. Keep it, with its focus.
  const pushed = titles.indexOf(place.last);
  const shown = titles.slice(0, pushed >= place.limit && pushed < place.limit + PAGE_SIZE ? pushed + 1 : place.limit);
  place.last = shown.at(-1) ?? "";
  const stages = shown.map((title) => normalizeZettelType(wiki.getTiddler(title)?.fields[ZETTEL_TYPE_FIELD]));
  const counts = [allTitles, ...Object.values(groups)].map((group) => group.length);
  const drawn = JSON.stringify([tab, counts, shown, stages]);
  if (drawn === this.drawn) return;
  this.drawn = drawn;
  container.replaceChildren();

  const mkBtn = (label: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = "tc-btn";
    b.onclick = onClick;
    b.dataset.zettelKey = label;
    return b;
  };

  const capture = document.createElement("div");
  capture.style.cssText = "display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;";
  for (const zettelType of ["fleeting", "literature", "permanent"] as const) {
    capture.appendChild(
      mkBtn(`New ${TAB_LABELS[zettelType]}`, () => {
        NewZettelWidget.prototype.invokeAction.call({
          wiki,
          dispatchEvent: (event: Record<string, unknown>) => this.dispatchEvent(event),
          zettelType,
          storyTitle: "$:/StoryList",
        } as unknown as WidgetInstance & NewZettelAttrs);
      }),
    );
  }
  capture.appendChild(
    mkBtn("Rediscover a note", () => {
      RandomZettelWidget.prototype.invokeAction.call({
        wiki,
        dispatchEvent: (event: Record<string, unknown>) => this.dispatchEvent(event),
        actionTiddler: undefined,
        storyTitle: "$:/StoryList",
      } as unknown as WidgetInstance & RandomZettelAttrs);
    }),
  );
  container.appendChild(capture);

  const tabRow = document.createElement("div");
  tabRow.setAttribute("role", "tablist");
  tabRow.setAttribute("aria-label", "Zettelkasten views");
  tabRow.style.cssText = "display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;";
  for (const tabId of ["all", "fleeting", "literature", "permanent", "untyped"] as const) {
    const count = tabId === "all" ? allTitles.length : groups[tabId].length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", tab === tabId ? "true" : "false");
    btn.textContent = `${TAB_LABELS[tabId]} (${count})`;
    btn.className = "tc-btn" + (tab === tabId ? " tc-popup-keep" : "");
    btn.dataset.zettelKey = `tab-${tabId}`;
    btn.onclick = () => {
      // Not a new object: a second copy of the view holds this one.
      if (self.zettelTab !== tabId && reached[tabId]) Object.assign(reached[tabId], { limit: PAGE_SIZE, last: "" });
      self.zettelTab = tabId;
      self.rerender(container);
    };
    tabRow.appendChild(btn);
  }
  container.appendChild(tabRow);

  const titleEl = document.createElement("p");
  titleEl.textContent = `${titles.length} note${titles.length === 1 ? "" : "s"}`;
  titleEl.style.cssText = "margin:0 0 12px;color:var(--foreground);";
  container.appendChild(titleEl);

  if (!titles.length) {
    const empty = document.createElement("p");
    empty.className = "tiddly-zettelkasten-empty";
    empty.textContent = "No notes here yet.";
    container.appendChild(empty);
    return;
  }

  const list = document.createElement("div");
  list.style.cssText = "display:flex;flex-direction:column;gap:8px;";
  shown.forEach((title, index) => {
    const row = document.createElement("div");
    row.style.cssText =
      "display:flex;justify-content:space-between;gap:10px;align-items:center;border:1px solid var(--border);border-radius:10px;padding:8px 12px;cursor:pointer;";
    row.dataset.zettelTitle = title;
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    const open = () => {
      this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };
    row.onclick = open;
    row.onkeydown = (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      // Enter held on Show more goes on to repeat here, in the first new row.
      if (!event.repeat) open();
    };
    const label = document.createElement("span");
    label.textContent = title;
    const badge = document.createElement("span");
    badge.textContent = stages[index] ?? "untyped";
    badge.style.cssText =
      "font-size:10.5px;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:0.04em;";
    row.appendChild(label);
    row.appendChild(badge);
    list.appendChild(row);
  });
  if (shown.length < titles.length) {
    const more = mkBtn(`Show more (${titles.length - shown.length} left)`, () => {
      place.limit = shown.length + PAGE_SIZE;
      self.rerender(container);
      // The button moves down or goes, so the focus goes to the first new row.
      container.querySelectorAll<HTMLElement>("[data-zettel-title]")[shown.length]?.focus({ preventScroll: true });
    });
    more.dataset.zettelKey = "more";
    more.style.alignSelf = "center";
    list.appendChild(more);
  }
  container.appendChild(list);
};

// ─── Home tile: Zettelkasten summary + quick capture ──────────────────────────

interface ZettelkastenHomeInstance extends WidgetInstance {}

function ZettelkastenHomeWidget(this: ZettelkastenHomeInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
}
ZettelkastenHomeWidget.prototype = new Widget(undefined, undefined);

ZettelkastenHomeWidget.prototype.render = function (this: ZettelkastenHomeInstance, parent, nextSibling) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  container.className = "home-zettelkasten-widget";
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  this.renderSummary(container);
};

ZettelkastenHomeWidget.prototype.execute = function () {};

ZettelkastenHomeWidget.prototype.refresh = function (
  this: ZettelkastenHomeInstance,
  changedTiddlers: Record<string, boolean>,
) {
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

ZettelkastenHomeWidget.prototype.renderSummary = function (this: ZettelkastenHomeInstance, container: HTMLElement) {
  const wiki = this.wiki;
  const titles = listZettelTitles(wiki);
  const groups = groupZettelsByType(titles, (title) => wiki.getTiddler(title)?.fields);

  container.appendChild(
    tileText(
      titles.length === 0
        ? "No notes yet."
        : `${titles.length} note${titles.length === 1 ? "" : "s"} · ${groups.fleeting.length} fleeting · ${groups.literature.length} literature · ${groups.permanent.length} permanent`,
    ),
  );

  const actions = [
    tileButton("New Zettel", () => {
      NewZettelWidget.prototype.invokeAction.call({
        wiki,
        dispatchEvent: (event: Record<string, unknown>) => this.dispatchEvent(event),
        zettelType: DEFAULT_ZETTEL_TYPE,
        storyTitle: "$:/StoryList",
      } as unknown as WidgetInstance & NewZettelAttrs);
    }),
  ];
  if (titles.length > 0) {
    actions.push(
      tileButton("Rediscover a note", () => {
        RandomZettelWidget.prototype.invokeAction.call({
          wiki,
          dispatchEvent: (event: Record<string, unknown>) => this.dispatchEvent(event),
          actionTiddler: undefined,
          storyTitle: "$:/StoryList",
        } as unknown as WidgetInstance & RandomZettelAttrs);
      }),
    );
  }
  container.appendChild(tileGroup("tiddly-tile-actions", actions));
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["action-newzettel"] = NewZettelWidget;
  exports["action-addtozettelkasten"] = AddToZettelkastenWidget;
  exports["action-cyclezetteltype"] = CycleZettelTypeWidget;
  exports["action-randomzettel"] = RandomZettelWidget;
  exports["tiddly-zettelkasten-manager"] = ZettelkastenManagerWidget;
  exports["tiddly-zettelkasten-home-widget"] = ZettelkastenHomeWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo || event.navigateTo === ZETTELKASTEN_VIEW_TITLE) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", ZETTELKASTEN_VIEW_TITLE);
      return event;
    });
  }
}

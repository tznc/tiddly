/**
 * Zettelkasten action + manager widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-zettelkasten/zettelkasten.js` (module-type: widget).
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

function addTitleToStoryTop(wiki: Wiki, storyTitle: string, title: string): void {
  const list = wiki.getTiddlerList(storyTitle);
  const filtered = list.filter((t) => t !== title);
  const next = [title, ...filtered];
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
  const title = uniqueZettelTitle("New Zettel", existingTitles);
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
  addTitleToStoryTop(wiki, this.storyTitle, title);
  this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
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
  addTitleToStoryTop(wiki, this.storyTitle, target);
  this.dispatchEvent({ type: "tm-navigate", navigateTo: target });
  return true;
};

// ─── Zettelkasten manager: grouped list + quick capture (ZettelkastenView) ────

interface ZettelkastenManager extends WidgetInstance {
  zettelTab: "all" | ZettelType | "untyped";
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
  this.renderList(container);
};

ZettelkastenManagerWidget.prototype.execute = function () {};

ZettelkastenManagerWidget.prototype.refresh = function (
  this: ZettelkastenManager,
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

ZettelkastenManagerWidget.prototype.renderList = function (this: ZettelkastenManager, container: HTMLElement) {
  const wiki = this.wiki;
  const allTitles = listZettelTitles(wiki);
  const groups = groupZettelsByType(allTitles, (title) => wiki.getTiddler(title)?.fields);
  const tab = this.zettelTab ?? "all";
  const titles = tab === "all" ? allTitles : groups[tab];
  const self = this;

  const rerender = () => {
    container.replaceChildren();
    self.renderList(container);
  };

  const mkBtn = (label: string, onClick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = "tc-btn";
    b.onclick = onClick;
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
    btn.onclick = () => {
      self.zettelTab = tabId;
      rerender();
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
  for (const title of titles) {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    const row = document.createElement("div");
    row.style.cssText =
      "display:flex;justify-content:space-between;gap:10px;align-items:center;border:1px solid var(--border);border-radius:10px;padding:8px 12px;cursor:pointer;";
    row.onclick = () => {
      this.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };
    const label = document.createElement("span");
    label.textContent = title;
    const badge = document.createElement("span");
    badge.textContent = normalizeZettelType(fields[ZETTEL_TYPE_FIELD]) ?? "untyped";
    badge.style.cssText =
      "font-size:10.5px;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:0.04em;";
    row.appendChild(label);
    row.appendChild(badge);
    list.appendChild(row);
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

  const heading = document.createElement("h2");
  heading.textContent = "Zettelkasten";
  heading.style.cssText = "margin:0 0 8px;font-size:14px;";
  container.appendChild(heading);

  const count = document.createElement("p");
  count.textContent =
    titles.length === 0
      ? "No notes yet."
      : `${titles.length} note${titles.length === 1 ? "" : "s"} · ${groups.fleeting.length} fleeting · ${groups.literature.length} literature · ${groups.permanent.length} permanent`;
  count.style.cssText = "margin:0 0 10px;color:var(--foreground);font-size:12.5px;";
  container.appendChild(count);

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;";

  const newBtn = document.createElement("button");
  newBtn.type = "button";
  newBtn.className = "tc-btn";
  newBtn.textContent = "New Zettel";
  newBtn.onclick = () => {
    NewZettelWidget.prototype.invokeAction.call({
      wiki,
      dispatchEvent: (event: Record<string, unknown>) => this.dispatchEvent(event),
      zettelType: DEFAULT_ZETTEL_TYPE,
      storyTitle: "$:/StoryList",
    } as unknown as WidgetInstance & NewZettelAttrs);
  };
  actions.appendChild(newBtn);

  if (titles.length > 0) {
    const randomBtn = document.createElement("button");
    randomBtn.type = "button";
    randomBtn.className = "tc-btn";
    randomBtn.textContent = "Rediscover a note";
    randomBtn.onclick = () => {
      RandomZettelWidget.prototype.invokeAction.call({
        wiki,
        dispatchEvent: (event: Record<string, unknown>) => this.dispatchEvent(event),
        actionTiddler: undefined,
        storyTitle: "$:/StoryList",
      } as unknown as WidgetInstance & RandomZettelAttrs);
    };
    actions.appendChild(randomBtn);
  }

  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "tc-btn";
  openBtn.textContent = "Open Zettelkasten";
  openBtn.onclick = () => {
    this.dispatchEvent({ type: "tm-navigate", navigateTo: ZETTELKASTEN_VIEW_TITLE });
  };
  actions.appendChild(openBtn);

  container.appendChild(actions);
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

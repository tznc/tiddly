/**
 * Home grid widgets for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-home/home.js` (module-type: widget).
 *
 * Any tiddler (shadow or real) tagged `$:/tags/HomeWidget` is a "home widget" tile.
 * Plugins declare one to add a card to the Home grid without touching this file --
 * see `caption` / `home-widget-priority` fields and the `$:/tags/HomeWidgetHidden`
 * per-widget show/hide toggle.
 */
// @ts-nocheck — TW widget prototype inheritance does not satisfy strict TypeScript.

declare const require: (path: string) => {
  widget: new (a?: unknown, b?: unknown) => unknown;
};
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
  hooks?: {
    addHook: (name: string, fn: (event: Record<string, unknown>) => Record<string, unknown>) => void;
  };
  wiki?: Wiki;
};

import { __iconNode as pinOffIcon } from "lucide-react/dist/esm/icons/pin-off.js";
import { __iconNode as pinIcon } from "lucide-react/dist/esm/icons/pin.js";
import { __iconNode as settingsIcon } from "lucide-react/dist/esm/icons/settings.js";
import { lucideSvg } from "../lib/lucide-dom";
import { isProtectedTitle } from "../shared-utils";
import { parseTwList, stringifyTwList } from "../shared-tags";
import { TRASH_STORE_TITLE, parseStore } from "../tiddly-trash/trash-core";
import {
  computeHomeSections,
  HOME_PINNED_FIELD,
  HOME_PINNED_VALUE,
  HOME_VIEW_TITLE,
  HOME_WIDGET_HIDDEN_TAG,
  HOME_WIDGET_PRIORITY_FIELD,
  HOME_WIDGET_TAG,
  isHomePinned,
  type HomeCandidate,
} from "../../template-src/shell-home";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  addTiddler(tiddler: unknown): void;
  deleteTiddler?(title: string): void;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  getTiddlerList(title: string, field?: string): string[];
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
  domNodes: Element[];
  parentDomNode?: Element | null;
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
    if (container) {
      container.replaceChildren();
      this.renderNotes(container);
    }
  }
  return false;
};

function listNoteCandidates(wiki: Wiki): HomeCandidate[] {
  const titles = wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]");
  return titles
    .filter((title) => !isProtectedTitle(title))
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
  const rerender = () => {
    container.replaceChildren();
    this.renderNotes(container);
  };

  const mkCard = (title: string, isPinned: boolean): HTMLElement => {
    const tiddler = wiki.getTiddler(title);
    const fields = tiddler?.fields ?? {};
    const card = document.createElement("div");
    card.className = "home-note-card" + (isPinned ? " home-note-card-pinned" : "");
    card.style.cssText =
      "border:1px solid var(--border);border-radius:10px;padding:10px 12px;cursor:pointer;display:flex;flex-direction:column;gap:6px;background:var(--card);";
    card.onclick = () => {
      $tw.rootWidget.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    };

    const head = document.createElement("div");
    head.style.cssText = "display:flex;justify-content:space-between;gap:8px;align-items:flex-start;";
    const hTitle = document.createElement("strong");
    hTitle.textContent = title;
    head.appendChild(hTitle);

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "tc-btn-invisible home-note-pin-btn";
    pinBtn.setAttribute("aria-label", isPinned ? "Unpin note" : "Pin note to top of Home");
    pinBtn.title = isPinned ? "Unpin" : "Pin to top";
    pinBtn.append(lucideSvg(isPinned ? pinOffIcon : pinIcon, 14));
    pinBtn.style.cssText = "border:none;background:transparent;cursor:pointer;line-height:1;flex-shrink:0;";
    pinBtn.onclick = (event) => {
      event.stopPropagation();
      toggleNotePinned(wiki, title);
      rerender();
    };
    head.appendChild(pinBtn);
    card.appendChild(head);

    const body = document.createElement("div");
    body.textContent = excerpt(fields.text) || "(No text)";
    body.style.cssText = "color:var(--foreground);font-size:12.5px;";
    card.appendChild(body);

    return card;
  };

  const heading = document.createElement("h2");
  heading.textContent = "Notes";
  heading.style.cssText = "margin:0 0 10px;font-size:14px;";
  container.appendChild(heading);

  if (pinned.length > 0) {
    const pinnedHeading = document.createElement("p");
    pinnedHeading.textContent = "Pinned";
    pinnedHeading.style.cssText =
      "margin:0 0 6px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted-foreground);";
    container.appendChild(pinnedHeading);

    const pinnedGrid = document.createElement("div");
    pinnedGrid.className = "home-note-grid home-note-grid-pinned";
    pinnedGrid.style.cssText =
      "display:grid;grid-template-columns:repeat(auto-fill, minmax(200px, 1fr));gap:10px;margin-bottom:16px;";
    for (const title of pinned) pinnedGrid.appendChild(mkCard(title, true));
    container.appendChild(pinnedGrid);
  }

  const recentHeading = document.createElement("p");
  recentHeading.textContent = "Recent";
  recentHeading.style.cssText =
    "margin:0 0 6px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted-foreground);";
  container.appendChild(recentHeading);

  if (recent.length === 0 && pinned.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "No notes yet.";
    empty.style.cssText = "color:var(--muted-foreground);font-size:12.5px;";
    container.appendChild(empty);
    return;
  }

  const recentGrid = document.createElement("div");
  recentGrid.className = "home-note-grid home-note-grid-recent";
  recentGrid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill, minmax(200px, 1fr));gap:10px;";
  for (const title of recent) recentGrid.appendChild(mkCard(title, false));
  container.appendChild(recentGrid);
};

// ─── Home grid: discovers $:/tags/HomeWidget tiles and transcludes each ───────

interface HomeGridInstance extends WidgetInstance {
  childWidgets: Array<{ destroy?(): void }>;
  outsideClickHandler?: (event: MouseEvent) => void;
  onDestroy?(): void;
}

function HomeGridWidget(this: HomeGridInstance, parseTreeNode: unknown, options: unknown) {
  this.childWidgets = [];
  this.initialise(parseTreeNode, options);
}
HomeGridWidget.prototype = new Widget(undefined, undefined);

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
    if (container) {
      for (const child of this.childWidgets) child.destroy?.();
      this.childWidgets = [];
      container.replaceChildren();
      this.renderGrid(container);
    }
  }
  return false;
};

interface HomeWidgetDescriptor {
  title: string;
  caption: string;
  priority: number;
  hidden: boolean;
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

HomeGridWidget.prototype.renderGrid = function (this: HomeGridInstance, container: HTMLElement) {
  const wiki = this.wiki;
  const widgets = listHomeWidgets(wiki);
  const rerender = () => {
    for (const child of this.childWidgets) child.destroy?.();
    this.childWidgets = [];
    container.replaceChildren();
    this.renderGrid(container);
  };

  const header = document.createElement("div");
  header.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;";
  const title = document.createElement("h1");
  title.textContent = "Home";
  title.style.cssText = "margin:0;font-size:20px;";
  header.appendChild(title);

  const customizeWrap = document.createElement("div");
  customizeWrap.style.cssText = "position:relative;";
  const customizeBtn = document.createElement("button");
  customizeBtn.type = "button";
  customizeBtn.className = "tc-btn";
  customizeBtn.style.cssText = "display:inline-flex;align-items:center;gap:6px;";
  customizeBtn.append(lucideSvg(settingsIcon, 14), "Customize");
  customizeWrap.appendChild(customizeBtn);

  const panel = document.createElement("div");
  panel.className = "home-customize-panel";
  panel.style.cssText =
    "display:none;position:absolute;right:0;top:calc(100% + 6px);z-index:20;min-width:220px;background:var(--popover);border:1px solid var(--border);border-radius:10px;box-shadow:var(--shadow-lg);padding:10px;";
  const panelHeading = document.createElement("p");
  panelHeading.textContent = "Show on Home";
  panelHeading.style.cssText =
    "margin:0 0 8px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.04em;color:var(--muted-foreground);";
  panel.appendChild(panelHeading);

  for (const widget of widgets) {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;gap:8px;align-items:center;cursor:pointer;font-size:12.5px;padding:4px 0;";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !widget.hidden;
    input.onchange = () => {
      toggleWidgetHidden(wiki, widget.title, !input.checked);
      rerender();
    };
    const label = document.createElement("span");
    label.textContent = widget.caption;
    row.appendChild(input);
    row.appendChild(label);
    panel.appendChild(row);
  }

  customizeBtn.onclick = (event) => {
    event.stopPropagation();
    panel.style.display = panel.style.display === "none" ? "block" : "none";
  };
  if (this.outsideClickHandler) document.removeEventListener("click", this.outsideClickHandler);
  this.outsideClickHandler = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (!target || customizeWrap.contains(target)) return;
    panel.style.display = "none";
  };
  document.addEventListener("click", this.outsideClickHandler);

  customizeWrap.appendChild(panel);
  header.appendChild(customizeWrap);
  container.appendChild(header);

  const body = document.createElement("div");
  body.className = "home-grid-body";
  body.style.cssText =
    "display:grid;grid-template-columns:repeat(auto-fill, minmax(280px, 1fr));gap:16px;align-items:start;";
  container.appendChild(body);

  for (const widget of widgets) {
    if (widget.hidden) continue;
    const card = document.createElement("div");
    card.className = "home-widget-card";
    card.style.cssText = "border:1px solid var(--border);border-radius:10px;padding:14px 16px;background:var(--card);";
    body.appendChild(card);
    const childWidget = wiki.makeTranscludeWidget(widget.title, {
      parentWidget: this,
      document,
      importPageMacros: true,
    });
    this.childWidgets.push(childWidget);
    childWidget.render(card, null);
  }

  if (widgets.every((widget) => widget.hidden)) {
    const empty = document.createElement("p");
    empty.textContent = "All Home widgets are hidden. Use Customize to show one.";
    empty.style.cssText = "color:var(--muted-foreground);font-size:12.5px;";
    body.appendChild(empty);
  }
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-notes-home-widget"] = NotesHomeWidget;
  exports["tiddly-home-grid"] = HomeGridWidget;
  if ($tw.hooks) {
    $tw.hooks.addHook("th-navigating", function (event) {
      if (!event || !event.navigateTo) {
        return event;
      }
      removeTitleFromStoryList($tw.wiki, "$:/StoryList", HOME_VIEW_TITLE);
      return event;
    });
  }
}

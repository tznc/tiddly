declare const require: TwRequire;
declare const exports: Record<string, unknown>;
declare const $tw: {
  browser?: boolean;
  Tiddler: new (...args: unknown[]) => unknown;
  wiki: Wiki;
  hooks?: { addHook(name: string, hook: (event: NavigateEvent) => NavigateEvent): void };
};

type NavigateEvent = { navigateTo?: string };

import React from "react";
import { createRoot, type Root } from "react-dom/client";

import { CALENDAR_VIEW_REQUESTED_EVENT, CalendarPage, type CalendarWikiAdapter } from "./calendar";
import { CALENDAR_VIEW_TITLE } from "./calendar-core";
import { takeNewRequest } from "../lib/note-types";
import type { TwRequire } from "../lib/tw-widget";
import { anchorTag } from "../anchors";
import { type AgendaWiki, loadDeadlineWarnings } from "../tiddly-org/agenda-wiki";
import { REMINDERS_VIEW_TITLE } from "../tiddly-reminders/reminders-core";
import { readStore, writeStore } from "../tiddly-reminders/reminders-ui";

type Wiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  addTiddler(tiddler: unknown): void;
  getCreationFields(): Record<string, unknown>;
  getModificationFields(): Record<string, unknown>;
  deleteTiddler(title: string): void;
  relinkTiddler(from: string, to: string, options: Record<string, boolean>): void;
  allTitles(): string[];
  tiddlerExists(title: string): boolean;
  isShadowTiddler(title: string): boolean;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
  makeTranscludeWidget(title: string, options: Record<string, unknown>): ViewWidget;
};

type ViewWidget = {
  render(parent: Element, nextSibling: Element | null): void;
  refresh(changes: Record<string, boolean>): boolean;
  destroy?(): void;
};

const VIEWS_FILTER = `[all[shadows+tiddlers]tag[${anchorTag("calendar-views")}]!has[draft.of]]`;

let requestedView: string | null = null;

/** A link to a plugin's calendar view opens it in the Calendar page. A view someone wrote opens as a note, to edit it. */
const openViewInCalendar = (event: NavigateEvent): NavigateEvent => {
  const title = event?.navigateTo;
  if (!title || $tw.wiki.tiddlerExists(title) || !$tw.wiki.isShadowTiddler(title)) return event;
  if (!$tw.wiki.filterTiddlers(VIEWS_FILTER).includes(title)) return event;
  requestedView = title;
  event.navigateTo = CALENDAR_VIEW_TITLE;
  window.dispatchEvent(new CustomEvent(CALENDAR_VIEW_REQUESTED_EVENT));
  return event;
};

interface WidgetInstance {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  render(parent: Element, nextSibling: Element | null): void;
  execute(): void;
  refresh?(changedTiddlers: Record<string, boolean>): boolean;
  destroy?(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
  dispatchEvent(event: Record<string, unknown>): boolean;
  wiki: Wiki;
  /** Mounted calendar-views tabs, refreshed with this widget. */
  __views: Set<ViewWidget>;
}

const Widget = require("$:/core/modules/widgets/widget.js").widget;

/** Only recognized custom event this widget's React tree listens for. */
const CALENDAR_CHANGED_EVENT = "tiddly-calendar:changed";
/** The Event kind in the New… menu sets this tiddler. */
const NEW_EVENT_TITLE = "$:/temp/tiddly-calendar/new";

function buildAdapter(self: WidgetInstance): CalendarWikiAdapter {
  const wiki = self.wiki;
  return {
    listEventTitles: () => wiki.filterTiddlers("[tag[CalendarEvent]!has[draft.of]sort[title]]", self),
    listTitles: () => wiki.allTitles(),
    getFields: (title) => wiki.getTiddler(title)?.fields,
    tiddlerExists: (title) => wiki.tiddlerExists(title),
    saveTiddler: (title, fields, from = title) => {
      const previous = wiki.getTiddler(from);
      const base = previous ?? wiki.getCreationFields();
      wiki.addTiddler(new $tw.Tiddler(base, { title }, fields, wiki.getModificationFields()));
    },
    deleteTiddler: (title) => {
      if (wiki.tiddlerExists(title)) wiki.deleteTiddler(title);
    },
    relinkTiddler: (from, to) => wiki.relinkTiddler(from, to, { dontRenameInTags: true, dontRenameInLists: true }),
    navigate: (title) => {
      self.dispatchEvent({ type: "tm-navigate", navigateTo: title });
    },
    takeNewRequest: () => takeNewRequest(wiki, NEW_EVENT_TITLE),
    listViews: () =>
      wiki.filterTiddlers(VIEWS_FILTER, self).map((title) => {
        const caption = wiki.getTiddler(title)?.fields.caption;
        return { title, caption: typeof caption === "string" && caption ? caption : title };
      }),
    takeRequestedView: () => {
      const view = requestedView;
      requestedView = null;
      return view;
    },
    mountView: (container, title) => {
      // Parented to this widget so tm-navigate and friends reach the story's navigator.
      const view = wiki.makeTranscludeWidget(title, { document, parentWidget: self, parseAsInline: false });
      view.render(container, null);
      self.__views.add(view);
      return () => {
        self.__views.delete(view);
        view.destroy?.();
        container.replaceChildren();
      };
    },
    remindersEnabled: () => wiki.getTiddler(REMINDERS_VIEW_TITLE) !== undefined,
    readReminders: readStore,
    writeReminders: writeStore,
    deadlineWarnings: (now) => loadDeadlineWarnings(wiki as unknown as AgendaWiki, now),
  };
}

interface CalendarPageInstance extends WidgetInstance {
  __calendarRoot?: Root | null;
}

function CalendarPageWidget(this: CalendarPageInstance, parseTreeNode: unknown, options: unknown) {
  this.initialise(parseTreeNode, options);
  this.__views = new Set();
}
CalendarPageWidget.prototype = new Widget(undefined, undefined);

CalendarPageWidget.prototype.render = function (
  this: CalendarPageInstance,
  parent: Element,
  nextSibling: Element | null,
) {
  this.parentDomNode = parent;
  this.computeAttributes();
  this.execute();
  const container = document.createElement("div");
  parent.insertBefore(container, nextSibling);
  this.domNodes.push(container);
  const root: Root = createRoot(container);
  this.__calendarRoot = root;
  root.render(React.createElement(CalendarPage, { wiki: buildAdapter(this) }));
};

CalendarPageWidget.prototype.execute = function () {};

CalendarPageWidget.prototype.refresh = function (this: CalendarPageInstance, changedTiddlers: Record<string, boolean>) {
  const significant = Object.keys(changedTiddlers).some(
    (title) => title === NEW_EVENT_TITLE || (!title.startsWith("$:/temp/") && !title.startsWith("$:/state/")),
  );
  for (const view of this.__views) view.refresh(changedTiddlers);
  if (significant && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CALENDAR_CHANGED_EVENT));
  }
  return false;
};

CalendarPageWidget.prototype.onDestroy = function (this: CalendarPageInstance) {
  this.__calendarRoot?.unmount?.();
  this.__calendarRoot = null;
};

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-calendar-page"] = CalendarPageWidget;
  $tw.hooks?.addHook("th-navigating", openViewInCalendar);
}
